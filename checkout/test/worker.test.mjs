import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {createHandler,quoteVariants} from '../src/worker-core.mjs';
const variants=JSON.parse(fs.readFileSync(new URL('../src/catalog.generated.json',import.meta.url)));
const origin='https://stinko-dinko.github.io';
const item={product_id:variants[0].product_id,size_id:variants[0].size_id,option_id:variants[0].option_id,quantity:1};
const uuid=()=>crypto.randomUUID();
function setup(liveMode=false){
 const db=new DatabaseSync(':memory:');
 db.exec(fs.readFileSync(new URL('../migrations/0001_orders.sql',import.meta.url),'utf8'));
 if(liveMode)db.exec(fs.readFileSync(new URL('../migrations/0002_live_orders.sql',import.meta.url),'utf8'));
 const ORDERS={prepare(sql){const stmt=db.prepare(sql);return {first:async()=>stmt.get(),bind(...args){return {run:async()=>stmt.run(...args),first:async()=>stmt.get(...args)}}}},batch:async stmts=>{db.exec('BEGIN');try{for(const s of stmts)await s.run();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}};
 const sessions=new Map();let creates=0,event;
 const stripe={checkout:{sessions:{create:async(p,opts)=>{creates++;const q=quoteVariants(variants,[item]);const s={id:(liveMode?'cs_live_':'cs_test_')+creates,livemode:liveMode,url:'https://checkout.stripe.com/c/pay/'+(liveMode?'cs_live_':'cs_test_')+creates,currency:'usd',amount_subtotal:q.subtotal,total_details:{amount_shipping:q.shipping,amount_tax:0},amount_total:q.subtotal+q.shipping,payment_status:'unpaid',status:'open',metadata:p.metadata};sessions.set(s.id,s);return s},retrieve:async id=>sessions.get(id)}},webhooks:{constructEventAsync:async(raw,sig)=>{if(sig!=='valid')throw Error('bad signature');return event}}};
 const handler=createHandler({variants,makeStripe:()=>stripe,liveMode});
 const env={STRIPE_SECRET_KEY:'rk_test_fake',STRIPE_WEBHOOK_SECRET:'whsec_fake',ORDERS,...(liveMode?{STRIPE_LIVE_SECRET_KEY:'rk_live_fake',STRIPE_LIVE_WEBHOOK_SECRET:'whsec_live_fake',STRIPE_LIVE_ENABLED:'true',STRIPE_LIVE_TAX_MODE:'no_tax_confirmed'}:{})};
 const checkout=(id=uuid(),items=[item],o=origin)=>handler(new Request('https://worker.test'+(liveMode?'/live':'')+'/checkout',{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify({request_id:id,items})}),env);
 const webhook=(e,sig='valid')=>{event=e;return handler(new Request('https://worker.test'+(liveMode?'/live':'')+'/webhook',{method:'POST',headers:{'Stripe-Signature':sig},body:'event'}),env)};
 return {db,env,handler,checkout,webhook,sessions,get creates(){return creates}};
}
test('all compiled variants retain price and shipping',()=>{
 for(const v of variants){const q=quoteVariants(variants,[{...v,quantity:1,price:0.01,unit_amount:1}]);assert.equal(q.subtotal,v.unit_amount);assert.equal(q.shipping,v.unit_amount>3500?0:450);}
});
test('checkout creates one stable session for a repeated request, rejects changed cart',async()=>{
 const t=setup(),id=uuid();
 const a=await t.checkout(id),b=await t.checkout(id);
 assert.equal(a.status,200);assert.equal(b.status,200);assert.equal(t.creates,1);assert.deepEqual(await a.json(),await b.json());
 assert.equal((await t.checkout(id,[{...item,quantity:2}])).status,409);
 assert.equal((await t.checkout(uuid(),[{...item,quantity:0}])).status,400);
 assert.equal((await t.checkout(uuid(),[item],'https://untrusted.example')).status,403);
});
test('webhook verifies signature, validates amounts, idempotently records paid orders',async()=>{
 const t=setup(),id=uuid();assert.equal((await t.checkout(id)).status,200);
 const s=[...t.sessions.values()][0];
 const e={id:'evt_test_one',livemode:false,type:'checkout.session.completed',data:{object:{id:s.id}}};
 assert.equal((await t.webhook(e,'no')).status,400);
 assert.equal((await t.webhook(e)).status,200);
 assert.equal(t.db.prepare('SELECT status FROM orders WHERE id=?').get(id).status,'pending');
 s.payment_status='paid';s.status='complete';
 assert.equal((await t.webhook({...e,id:'evt_test_two',type:'checkout.session.async_payment_succeeded'})).status,200);
 assert.equal((await t.webhook(e)).status,200);
 assert.equal(t.db.prepare('SELECT status FROM orders WHERE id=?').get(id).status,'paid');
 assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM processed_events').get().n,2);
 s.amount_total++;
 assert.equal((await t.webhook(e)).status,400);
});
test('live secret rejected and missing webhook secret prevents checkout',async()=>{
 const t=setup();t.env.STRIPE_SECRET_KEY='rk_live_fake';assert.equal((await t.checkout()).status,503);
 t.env.STRIPE_SECRET_KEY='rk_test_fake';delete t.env.STRIPE_WEBHOOK_SECRET;assert.equal((await t.checkout()).status,503);
});

test('live checkout fail-closed, separate records, verified live events only',async()=>{
 const t=setup(true),id=uuid();const ready=()=>t.handler(new Request('https://worker.test/live/ready',{headers:{Origin:origin}}),t.env);
 assert.equal((await (await ready()).json()).ready,true);
 t.env.STRIPE_LIVE_ENABLED='false';assert.equal((await (await ready()).json()).ready,false);assert.equal((await t.checkout(id)).status,503);
 t.env.STRIPE_LIVE_ENABLED='true';t.env.STRIPE_LIVE_SECRET_KEY='rk_test_fake';assert.equal((await t.checkout(id)).status,503);
 t.env.STRIPE_LIVE_SECRET_KEY='rk_live_fake';delete t.env.STRIPE_LIVE_TAX_MODE;assert.equal((await t.checkout(id)).status,503);
 t.env.STRIPE_LIVE_TAX_MODE='no_tax_confirmed';assert.equal((await t.checkout(id,[item],'https://stinkos-checkout-test.stinkoscorner.workers.dev')).status,403);
 assert.equal((await t.checkout(id)).status,200);assert.equal((await t.checkout(id)).status,200);assert.equal(t.creates,1);
 assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM orders').get().n,0);
 const s=[...t.sessions.values()][0];s.payment_status='paid';s.status='complete';
 const e={id:'evt_live_one',livemode:true,type:'checkout.session.completed',data:{object:{id:s.id,metadata:s.metadata}}};
 assert.equal((await t.webhook({...e,livemode:false})).status,400);assert.equal((await t.webhook(e,'bad')).status,400);
 assert.equal((await t.webhook(e)).status,200);assert.equal(t.db.prepare('SELECT status FROM live_orders WHERE id=?').get(id).status,'paid');
 assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM live_processed_events').get().n,1);
 assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM processed_events').get().n,0);
});

test('live health reports safe configuration flags without opening or charging checkout',async()=>{
 const t=setup(true);
 t.env.STRIPE_LIVE_ENABLED='false';
 t.env.STRIPE_LIVE_TAX_MODE='automatic';
 const health=()=>t.handler(new Request('https://worker.test/live/health'),t.env);
 assert.deepEqual(await (await health()).json(),{restricted_key_configured:true,webhook_configured:true,automatic_tax_configured:true,checkout_enabled:false,database_ready:true});
 assert.equal(t.creates,0);
 delete t.env.STRIPE_LIVE_SECRET_KEY;
 assert.equal((await (await health()).json()).restricted_key_configured,false);
 assert.equal(t.creates,0);
});
test('live order status is available from the live status route only',async()=>{
 const t=setup(true),id=uuid();assert.equal((await t.checkout(id)).status,200);
 const status=await t.handler(new Request('https://worker.test/live/status?order='+id,{headers:{Origin:origin}}),t.env);
 assert.equal(status.status,200);assert.deepEqual(await status.json(),{status:'created'});
 const forbidden=await t.handler(new Request('https://worker.test/live/status?order='+id,{headers:{Origin:'https://untrusted.example'}}),t.env);
 assert.equal(forbidden.status,403);
});

test('existing live key binding spelling works and test keys are still rejected',async()=>{
 const t=setup(true);
 delete t.env.STRIPE_LIVE_SECRET_KEY;
 t.env.STRIPE_LIVE_SEVRET_KEY='rk_live_fake';
 const health=()=>t.handler(new Request('https://worker.test/live/health'),t.env);
 assert.equal((await (await health()).json()).restricted_key_configured,true);
 t.env.STRIPE_LIVE_SEVRET_KEY='rk_test_fake';
 assert.equal((await (await health()).json()).restricted_key_configured,false);
 assert.equal((await t.checkout()).status,503);
 assert.equal(t.creates,0);
});
