const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowed = new Map([
 ['https://stinko-dinko.github.io','https://stinko-dinko.github.io/stinkos-corner/'],
 ['https://stinkoscorner.com','https://stinkoscorner.com/'],
 ['https://www.stinkoscorner.com','https://www.stinkoscorner.com/'],
 ['https://stinkos-checkout-test.stinkoscorner.workers.dev','https://stinkos-checkout-test.stinkoscorner.workers.dev/']
]);
const key = i => JSON.stringify([i.product_id,i.size_id,i.option_id??null]);
class HttpError extends Error {constructor(status,message){super(message);this.status=status}}
const err=(status,message)=>{throw new HttpError(status,message)};
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,'0')).join('');
const headers=origin=>({'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin',...(allowed.has(origin)?{'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'POST,GET,OPTIONS','Access-Control-Allow-Headers':'Content-Type'}:{})});
const response=(status,data,origin)=>new Response(JSON.stringify(data),{status,headers:headers(origin)});
export function quoteVariants(variants,cart){
 if(!Array.isArray(cart)||cart.length===0||cart.length>40)err(400,'Cart must have 1 to 40 lines.');
 const catalogue=new Map(variants.map(v=>[key(v),v])),lines=new Map();
 for(const i of cart){
  if(!i||typeof i.product_id!=='string'||typeof i.size_id!=='string'||(i.option_id!=null&&typeof i.option_id!=='string')||!Number.isInteger(i.quantity)||i.quantity<1||i.quantity>99)err(400,'Invalid cart line.');
  const k=key(i),matched=catalogue.get(k);
  if(!matched)err(400,'A product or option is no longer available.');
  const item=lines.get(k)||{...matched,quantity:0};item.quantity+=i.quantity;
  if(item.quantity>99)err(400,'At most 99 identical items per order.');
  lines.set(k,item);
 }
 const sorted=[...lines.values()].sort((a,b)=>key(a).localeCompare(key(b)));
 const subtotal=sorted.reduce((n,i)=>n+i.unit_amount*i.quantity,0);
 return {lines:sorted,subtotal,shipping:subtotal>3500?0:450};
}
export function createHandler({variants,makeStripe,cryptoProvider}){
 return async (req,env)=>{
  const url=new URL(req.url);
  const origin=req.headers.get('Origin')||((url.origin==='https://stinkos-checkout-test.stinkoscorner.workers.dev'&&url.pathname==='/status'&&req.method==='GET'&&req.headers.get('Sec-Fetch-Site')==='same-origin')?url.origin:'');
  try {
   if(req.method==='OPTIONS'){
    if(!allowed.has(origin))err(403,'Origin not allowed.');
    return new Response(null,{status:204,headers:headers(origin)});
   }
   // Test-only deployment. A deliberate reviewed configuration change is needed for live mode.
   if(!env.STRIPE_SECRET_KEY?.startsWith('rk_test_')&&!env.STRIPE_SECRET_KEY?.startsWith('sk_test_'))err(503,'Checkout testing is not configured.');
   const stripe=makeStripe(env.STRIPE_SECRET_KEY);
   if(url.pathname==='/webhook'&&req.method==='POST'){
    if(!env.STRIPE_WEBHOOK_SECRET)err(503,'Webhook not configured.');
    const raw=await req.text(), sig=req.headers.get('Stripe-Signature');
    if(!sig)err(400,'Missing signature.');
    let event;
    try {event=await stripe.webhooks.constructEventAsync(raw,sig,env.STRIPE_WEBHOOK_SECRET,undefined,cryptoProvider);} catch{err(400,'Invalid signature.');}
    if(event.livemode!==false)err(400,'Test events only.');
    if(!['checkout.session.completed','checkout.session.async_payment_succeeded','checkout.session.async_payment_failed','checkout.session.expired'].includes(event.type))return response(200,{received:true},origin);
    const session=await stripe.checkout.sessions.retrieve(event.data.object.id);
    const id=session.metadata?.order_id;
    if(!UUID.test(id||''))err(400,'Unknown order.');
    const order=await env.ORDERS.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
    if(!order)err(503,'Order not ready.');
    if((order.session_id&&order.session_id!==session.id)||session.livemode!==false||session.currency!=='usd'||session.amount_subtotal!==order.subtotal||session.total_details?.amount_shipping!==order.shipping||session.amount_total!==order.subtotal+order.shipping+Number(session.total_details?.amount_tax||0))err(400,'Order mismatch.');
    const status=session.payment_status==='paid'?'paid':session.status==='expired'?'expired':event.type==='checkout.session.async_payment_failed'?'failed':'pending';
    // Never allow an old unpaid webhook to overwrite a confirmed payment.
    await env.ORDERS.batch([
     env.ORDERS.prepare('UPDATE orders SET session_id=COALESCE(session_id,?), status=CASE WHEN status=\'paid\' THEN status ELSE ? END,updated_at=unixepoch() WHERE id=? AND (session_id IS NULL OR session_id=?)').bind(session.id,status,id,session.id),
     env.ORDERS.prepare('INSERT OR IGNORE INTO processed_events(event_id,order_id) VALUES (?,?)').bind(event.id,id)
    ]);
    return response(200,{received:true},origin);
   }
   if(!allowed.has(origin))err(403,'Origin not allowed.');
   if(url.pathname==='/status'&&req.method==='GET'){
    const id=url.searchParams.get('order');
    if(!UUID.test(id||''))err(400,'Invalid order.');
    const order=await env.ORDERS.prepare('SELECT status FROM orders WHERE id=?').bind(id).first();
    return response(order?200:404,order?{status:order.status}:{error:'Unknown order'},origin);
   }
   if(url.pathname!=='/checkout' || req.method!=='POST')err(404,'Not found.');
   if(!env.STRIPE_WEBHOOK_SECRET)err(503,'Checkout testing is not configured.');
   if(!req.headers.get('content-type')?.includes('application/json'))err(415,'Use JSON.');
   const raw=await req.text();
   if(raw.length>30000)err(413,'Cart too large.');
   let body;try{body=JSON.parse(raw)}catch{err(400,'Invalid JSON.')}
   if(!UUID.test(body?.request_id||''))err(400,'Invalid checkout request.');
   const id=body.request_id,base=allowed.get(origin);
   const quote=quoteVariants(variants,body.items);
   const stored=JSON.stringify(quote);
   const fingerprint=await hash(JSON.stringify({quote,origin}));
   await env.ORDERS.prepare("INSERT OR IGNORE INTO orders(id,fingerprint,quote,subtotal,shipping,status) VALUES (?,?,?,?,?,'created')").bind(id,fingerprint,stored,quote.subtotal,quote.shipping).run();
   const order=await env.ORDERS.prepare('SELECT * FROM orders WHERE id=?').bind(id).first();
   if(!order||order.fingerprint!==fingerprint)err(409,'Cart has changed. Start a new checkout.');
   if(order.status==='paid')return response(409,{error:'This order has already been paid.'},origin);
   // Stable parameters, idempotency key, and durable state protect retries.
   if(order.session_id){
    const existing=await stripe.checkout.sessions.retrieve(order.session_id);
    if(existing.status==='open'&&existing.url)return response(200,{url:existing.url,order:id},origin);
    err(409,'This checkout is closed. Start a new checkout.');
   }
   const session=await stripe.checkout.sessions.create({
    mode:'payment',ui_mode:'hosted_page',integration_identifier:'stinkos_web_pektmavn',
    line_items:quote.lines.map(item=>({quantity:item.quantity,price_data:{currency:'usd',unit_amount:item.unit_amount,product_data:{name:item.title,description:item.description,metadata:{product_id:item.product_id,size_id:item.size_id,option_id:item.option_id||''}}}})),
    shipping_address_collection:{allowed_countries:['US']},
    shipping_options:[{shipping_rate_data:{type:'fixed_amount',display_name:quote.shipping?'Domestic shipping & handling':'Free domestic shipping',fixed_amount:{amount:quote.shipping,currency:'usd'}}}],
    success_url:base+'cart.html?checkout=returned&order='+id,cancel_url:base+'cart.html?checkout=cancelled&order='+id,
    metadata:{order_id:id},client_reference_id:id
   },{idempotencyKey:'stinkos-checkout-'+id});
   if(session.livemode!==false||!session.url||!session.id)err(502,'Stripe test checkout did not initialize.');
   await env.ORDERS.prepare('UPDATE orders SET session_id=COALESCE(session_id,?), updated_at=unixepoch() WHERE id=? AND (session_id IS NULL OR session_id=?)').bind(session.id,id,session.id).run();
   return response(200,{url:session.url,order:id},origin);
  }catch(e){return response(e.status||502,{error:e.status?e.message:'Checkout temporarily unavailable. Please try again.'},origin);}
 };
}
