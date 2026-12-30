// Trust only the server's bundled catalog and pricing rules.
export function makeQuote(catalog, pricing, items) {
  if (!Array.isArray(items) || !items.length || items.length > 40) throw Error('Cart must contain 1 to 40 lines.');
  const products = new Map(catalog.products.map(p => [p.product_id, p]));
  const merged = new Map();
  for (const item of items) {
    if (!item || typeof item.product_id !== 'string' || typeof item.size_id !== 'string' ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
        (item.option_id != null && typeof item.option_id !== 'string')) throw Error('Invalid cart item.');
    const p = products.get(item.product_id);
    if (!p || p.active !== true || p.status !== 'Live' || /out of stock|sold out|preorder/i.test(String(p.inventory_status || ''))) throw Error('An item is unavailable.');
    const optionId = item.option_id || null;
    const options = pricing.materialOptions(p);
    if (!options.length && optionId !== null) throw Error('Invalid product option.');
    const price = pricing.priceFor(catalog, p, item.size_id, optionId);
    if (!Number.isFinite(price) || price <= 0 || Math.abs(price * 100 - Math.round(price * 100)) > 1e-6) throw Error('An item or price is unavailable.');
    const size = pricing.sizeOptions(p).find(o => o.size_id === item.size_id);
    const option = options.find(o => pricing.optionKey(p,o) === optionId);
    const optionLabel = option ? (p.product_type === 'decal' ? [option.color,option.finish].filter(Boolean).join(' / ') : option.name || option.label || option.finish_id) : '';
    const key = JSON.stringify([item.product_id,item.size_id,optionId]);
    const line = merged.get(key) || {product_id:item.product_id,size_id:item.size_id,option_id:optionId,title:p.title,description:[size.label,optionLabel].filter(Boolean).join(' | '),unit_amount:Math.round(price*100),quantity:0};
    line.quantity += item.quantity;
    if (line.quantity > 99) throw Error('A cart line may contain up to 99 items.');
    merged.set(key,line);
  }
  const lines = [...merged.values()].sort((a,b)=>JSON.stringify([a.product_id,a.size_id,a.option_id]).localeCompare(JSON.stringify([b.product_id,b.size_id,b.option_id])));
  const subtotal = lines.reduce((sum,x)=>sum+x.unit_amount*x.quantity,0);
  const shipping = subtotal > 3500 ? 0 : 450;
  return {lines,subtotal,shipping,total_before_tax:subtotal+shipping,currency:'usd'};
}
