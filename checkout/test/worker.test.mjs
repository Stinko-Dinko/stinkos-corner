import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import {createHandler,quoteVariants} from '../src/worker-core.mjs';
const variants=JSON.parse(fs.readFileSync(new URL('../src/catalog.generated.json',import.meta.url)));
const origin='https://stinko-dinko.github.io';
const item={product_id:variants[0].product_id,size_id:variants[0].size_id,option_id:variants[0].option_id,quantity:1};
const uuid=()=>crypto.randomUUID();
function setup(){
 const db=new DatabaseSync(':memory:');
 db.exec(fs.readFileSync(new URL('../migrations/0001_orders.sql',import.meta.url),'utf8'));
 const ORDERS={prepare(sql){const stmt=db.prepare(sql);return {bind(...args){return {run:async()=>stmt.run(...args),first:async()=>stmt.get(...args)}}}},batch:async stmts=>{db.exec('BEGIN');try{for(const s of stmts)await s.run();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}}};
 const sessions=new Map();let creates=0,event;
 const stripe={checkout:{sessions:{create:async(p,opts)=>{creates++;const q=quoteVariants(variants,[item]);const s={id:'cs_test_'+creates,livemode:false,url:'https://checkout.stripe.com/c/pay/cs_test_'+creates,currency:'usd',amount_subtotal:q.subtotal,total_details:{amount_shipping:q.shipping,amount_tax:0},amount_total:q.subtotal+q.shipping,payment_status:'unpaid',status:'open',metadata:p.metadata};sessions.set(s.id,s);return s},retrieve:async id=>sessions.get(id)}},webhooks:{constructEventAsync:async(raw,sig)=>{if(sig!=='valid')throw Error('bad signature');return event}}};
 const handler=createHandler({variants,makeStripe:()=>stripe});
 const env={STRIPE_SECRET_KEY:'rk_test_fake',STRIPE_WEBHOOK_SECRET:'whsec_fake',ORDERS};
 const checkout=(id=uuid(),items=[item],o=origin)=>handler(new Request('https://worker.test/checkout',{method:'POST',headers:{Origin:o,'Content-Type':'application/json'},body:JSON.stringify({request_id:id,items})}),env);
 const webhook=(e,sig='valid')=>{event=e;return handler(new Request('https://worker.test/webhook',{method:'POST',headers:{'Stripe-Signature':sig},body:'event'}),env)};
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
