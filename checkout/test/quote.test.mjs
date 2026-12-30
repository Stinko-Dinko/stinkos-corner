import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {makeQuote} from '../src/quote.mjs';
const require=createRequire(import.meta.url);
globalThis.window=globalThis;
require('../../data/catalog.js');
require('../../data/pricing.js');
const c=window.STINKOS_CATALOG,p=window.STINKO_PRICING;
const all=c.products.flatMap(product=>p.sizeOptions(product).flatMap(size=>{
  if (!size.available) return [];
  const options=p.materialOptions(product);
  return (options.length?options.filter(o=>o.available).map(o=>p.optionKey(product,o)):[null]).flatMap(option=>{
    const amount=p.priceFor(c,product,size.size_id,option);
    return product.active&&product.status==='Live'&&Number.isFinite(amount)&&amount>0 ? [{product_id:product.product_id,size_id:size.size_id,option_id:option,quantity:1,amount}] : [];
  });
}));
test('each valid catalog variant matches server pricing',()=>{
  assert.ok(all.length>0);
  for(const i of all){const quote=makeQuote(c,p,[i]);assert.equal(quote.subtotal,Math.round(i.amount*100));}
});
test('ignores tampered client price and title',()=>{
 const i=all[0]; const q=makeQuote(c,p,[{...i,price:0.01,title:'fake'}]);assert.equal(q.subtotal,Math.round(i.amount*100));assert.notEqual(q.lines[0].title,'fake');
});
test('free shipping strictly over $35',()=>{
 const fixture={products:[{product_id:'sample',active:true,status:'Live',product_type:'magnet',size_options:[{size_id:'one',label:'One',available:true}],price_override:35}]};
 const it={product_id:'sample',size_id:'one',option_id:null,quantity:1};
 assert.equal(makeQuote(fixture,p,[it]).shipping,450);
 assert.equal(makeQuote(fixture,p,[{...it,quantity:2}]).shipping,0);
 fixture.products[0].price_override=35.01;
 assert.equal(makeQuote(fixture,p,[it]).shipping,0);
});
test('rejects invalid quantities, unavailable options, unknown products, and duplicate limit bypass',()=>{
 const i=all[0]; for(const mutation of [{quantity:0},{quantity:0.5},{quantity:'2'},{quantity:100},{size_id:'wrong'},{option_id:'wrong'},{product_id:'unknown'}]){
 assert.throws(()=>makeQuote(c,p,[{...i,...mutation}]));}
 assert.throws(()=>makeQuote(c,p,[{...i,quantity:60},{...i,quantity:40}]));
 assert.equal(makeQuote(c,p,[i,i]).lines[0].quantity,2);
});
test('rejects coming soon',()=>{
 const i=all[0]; const modified={...c,products:c.products.map(x=>x.product_id===i.product_id?{...x,status:'Coming Soon'}:x)};
 assert.throws(()=>makeQuote(modified,p,[i]));
});
console.log('Catalog variants checked:',all.length);
