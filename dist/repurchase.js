const unavailable = {
  unavailable:'This product is no longer available.',
  quantity:'The total would exceed available stock or fall below the current minimum.'
};

export async function repurchaseItems(items, accountId, request, readBasket, active) {
  const before = await readBasket();
  if(!before){if(!active())return null;throw Error('The basket changed. Try again after it finishes refreshing.');}
  const lines = new Map();
  const added = [], skipped = [], unconfirmed = [];
  for (const item of items) {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(item.sku) || !Number.isSafeInteger(item.qty) || item.qty < 1 || item.qty > 100000) {
      skipped.push({...item,error:'This order line cannot be added.'});
      continue;
    }
    const previous = lines.get(item.sku);
    lines.set(item.sku,{...item,qty:item.qty+(previous?.qty??0)});
  }
  const pending = [...lines.values()].filter(item=>{
    if(item.qty<=100000)return true;
    skipped.push({...item,error:'This order quantity cannot be added.'});
    return false;
  });
  let basket = before, refreshFailed = false;
  // The shopping route limits JSON to 8 KiB, including SKUs up to 100 ASCII characters.
  const batchSize=60;
  for (let index=0; index<pending.length && active(); index+=batchSize) {
    const batch = pending.slice(index,index+batchSize);
    let result;
    try {
      result = await request('/api/shopping',{action:'merge',accountId,items:batch.map(({sku,qty})=>({sku,quantity:qty}))},{signal:AbortSignal.timeout(10000)});
    } catch {
      // A failed response may arrive after the database commits. Never replay it.
      unconfirmed.push(...batch);
      skipped.push(...pending.slice(index+batchSize).map(item=>({...item,error:'Stopped after the previous request could not be confirmed.'})));
      break;
    }
    if(!active())return null;
    const accepted = new Set(result.merged.map(line=>line.sku));
    const rejected = new Map(result.skipped.map(line=>[line.sku,line.reason]));
    for(const item of batch){
      if(accepted.has(item.sku))added.push(item);
      else if(rejected.has(item.sku))skipped.push({...item,error:unavailable[rejected.get(item.sku)]??unavailable.unavailable});
      else unconfirmed.push(item);
    }
  }
  if(!active())return null;
  try { basket = await readBasket();refreshFailed=!basket; }
  catch { refreshFailed = true; }
  if(!active())return null;
  return {added,skipped,unconfirmed:unconfirmed.map(item=>({...item,
    observed:refreshFailed?null:(basket[item.sku]??0)-(before[item.sku]??0)
  })),refreshFailed};
}
