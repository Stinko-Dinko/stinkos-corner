import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
const source = process.env.CATALOG_ROOT || path.resolve('../data');
const ctx = vm.createContext({window:{}});
for (const name of ['catalog.js','pricing.js']) vm.runInContext(fs.readFileSync(path.join(source,name),'utf8'),ctx,{filename:name});
const catalog=ctx.window.STINKOS_CATALOG;
const p=ctx.window.STINKO_PRICING;
if (!catalog?.products?.length || !catalog?.pricing_rules?.length) throw Error('Missing trusted product data');
const variants=[];
for (const product of catalog.products) {
 if (!product.active || product.status!=='Live' || /out of stock|sold out|preorder/i.test(String(product.inventory_status||''))) continue;
 for(const size of p.sizeOptions(product).filter(x=>x.available)){
  const opts=p.materialOptions(product);
  for(const option of opts.length?opts.filter(x=>x.available):[null]){
   const optionId=option?p.optionKey(product,option):null;
   const amount=p.priceFor(catalog,product,size.size_id,optionId);
   if(!Number.isFinite(amount)||amount<=0||Math.abs(amount*100-Math.round(amount*100))>1e-6)continue;
   const optionLabel=option?(product.product_type==='decal'?[option.color,option.finish].filter(Boolean).join(' / '):option.name||option.label||option.finish_id):'';
   variants.push({product_id:product.product_id,size_id:size.size_id,option_id:optionId,title:product.title,description:[size.label,optionLabel].filter(Boolean).join(' | '),unit_amount:Math.round(amount*100)});
  }
 }
}
fs.writeFileSync('src/catalog.generated.json',JSON.stringify(variants));
console.log('Trusted available variants:',variants.length);

// Build the separate sandbox cart from the reviewed storefront snapshot, never from secrets.
const previewAssets = {'/cart.html':fs.readFileSync('test-preview.html','utf8')};
for(const name of ['catalog.js','pricing.js','navigation.js'])previewAssets['/data/'+name]=fs.readFileSync(path.join(source,name),'utf8');
fs.writeFileSync('src/preview.generated.mjs','export default '+JSON.stringify(previewAssets)+';');
