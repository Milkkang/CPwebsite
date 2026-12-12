export const categories = [
  ['personal-care','Personal Care','✳','sage'], ['hair-care','Hair Care','✿','lilac'],
  ['oral-care','Oral Care','✦','blue'], ['skin-care','Skin Care','◇','peach'],
  ['home-cleaning','Home Cleaning','▧','sage'], ['laundry','Laundry','◈','blue'],
  ['paper-tissues','Paper & Tissues','▤','sand'], ['baby-family','Baby & Family','♡','peach'],
  ['food-pantry','Food & Pantry','◍','sand'], ['snacks-drinks','Snacks & Drinks','✺','lilac'],
  ['others','Others','＋','sage']
];
export const cash = cents => 'S$' + (cents / 100).toFixed(2);
export const escape = value => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
export const categoryName = id => categories.find(c => c[0] === id)?.[1] ?? 'Others';
export const stock = product => product.variants.reduce((sum, row) => sum + row.stock, 0);
export const productPrice = product => Math.min(...product.variants.map(row => row.price));
export const statusList = ['Processing','Shipped','Delivered','Cancelled'];
export const orderDate = () => new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Singapore',dateStyle:'short'}).format(new Date());
export const imageUrl = value => {
  const url = String(value ?? '').trim();
  return /^(https:\/\/[^\s]+|assets\/[a-z0-9_-]+\.webp)$/i.test(url) ? url : '';
};

export const homepageDefaults = {
  eyebrow:'CP VALUE MART · SINGAPORE',title:'Everyday essentials,\nwithin easy reach.',
  description:'Shop personal care, household favourites and pantry staples in one place.',
  primaryLabel:'Shop all products',primaryPath:'/shop',secondaryLabel:'View offers',secondaryPath:'/offers',
  categoryTitle:'Shop by category',categoryIds:categories.map(([id])=>id),heroProductIds:[]
};
export const homepageSettings = () => ({...homepageDefaults,...state.settings.homepage});

export const state = {
  products:[],shoppingProducts:[],orders:[],cart:{},saved:[],recentlyViewed:[],account:null,nextOrder:1044,coupon:'',
  settings:{shipping:390,threshold:5000},coupons:[]
};

function initialAdminState() {
  return {products:[],categories:[],searches:{},orders:[],archivedOrders:[],traffic:null,trafficError:'',
    settings:{shipping:0,threshold:0,homepage:{}},coupons:[]};
}
export const adminState=initialAdminState();
export function clearAdminState(){Object.assign(adminState,initialAdminState());}
export const findAdminProduct=id=>adminState.products.find(row=>row.id===id);
export const adminHomepageSettings=()=>({...homepageDefaults,...adminState.settings.homepage});

const legacyStateKeys=['cvm-preview-13m-20261118-v1','cvm-preview-2026-v2'];
// No fields from the previous store are durable preferences. Coupons belong to the
// current basket, and shopping and order data are loaded by the authenticated API.
function clearLegacyState() {
  try { for(const key of legacyStateKeys)localStorage.removeItem(key); } catch {}
}
clearLegacyState();
export function reset() { state.coupon='';clearLegacyState(); }
export function findProduct(id) { return state.products.find(p=>p.id===id)??state.shoppingProducts.find(p=>p.id===id); }
export function getVariant(sku,products=[...state.shoppingProducts,...state.products]) {
  for (const product of products) {
    const variant=product.variants.find(v=>v.sku===sku);
    if (variant) return {product,variant};
  }
  return null;
}
function cartProblem(row,qty) {
  if(!row||row.product.status!=='Published') return 'This item is unavailable.';
  if(!Number.isSafeInteger(qty)||qty<row.variant.min) return 'Minimum quantity is '+row.variant.min+'.';
  if(qty>row.variant.stock) return 'Only '+row.variant.stock+' available.';
}
export function setCart(sku, qty) {
  if (!qty) { delete state.cart[sku]; return; }
  const error=cartProblem(getVariant(sku),qty);
  if(error) return error;
  state.cart[sku]=qty;
}
export function cartLines() {
  return Object.entries(state.cart).map(([sku,qty])=>({sku,qty,...getVariant(sku)}));
}
export function totals(lines=cartLines(), code=state.coupon) {
  const subtotal=lines.reduce((sum,line)=>sum+(line.variant?.price??0)*line.qty,0);
  let shipping=subtotal && subtotal<state.settings.threshold ? state.settings.shipping : 0;
  let discount=0;
  const coupon=state.coupons.find(c=>c.active&&c.code===code);
  const valid=Boolean(coupon&&subtotal>0&&subtotal>=coupon.min);
  if (valid) {
    if (coupon.type==='shipping') shipping=0;
    if (coupon.type==='fixed') discount=Math.min(subtotal,coupon.amount);
    if (coupon.type==='percent') discount=Math.round(subtotal*coupon.amount/100);
  }
  return {subtotal,shipping,discount,total:subtotal+shipping-discount,valid};
}
export function makeOrder(fields) {
  if (!state.account) return {error:'Sign in to complete checkout.'};
  const lines=cartLines();
  if (!lines.length) return {error:'Your basket is empty.'};
  const invalid=lines.some(({product,variant,qty})=>
    product?.status!=='Published'||!variant||qty>variant.stock||qty<variant.min);
  if (invalid) return {error:'An item has changed. Review your basket before placing the order.'};
  const amounts=totals(lines);
  for (const {variant,qty} of lines) variant.stock-=qty;
  const order={
    id:'CVM-'+state.nextOrder++,date:orderDate(),email:state.account.email,
    name:fields.name,address:fields.address,postal:fields.postal,status:'Processing',tracking:'',
    items:lines.map(({product,variant,qty})=>({
      productId:product.id,sku:variant.sku,name:product.name,option:variant.name,price:variant.price,qty
    })),
    totals:amounts
  };
  state.orders.unshift(order); state.cart={}; state.coupon='';
  return {order};
}
const AUTO_RECEIPT_DELAY=3*24*60*60*1000;

export function updateOrder(order,status,tracking,now=Date.now()) {
  if (!statusList.includes(status) || (order.status==='Cancelled'&&status!==order.status)) return 'Cancelled orders are closed.';
  if (status==='Shipped'&&!tracking) return 'Enter a tracking number before marking as shipped.';
  if (status==='Cancelled'&&order.status!=='Cancelled') {
    for (const item of order.items) {
      const row=getVariant(item.sku);
      if (row) row.variant.stock+=item.qty;
    }
  }
  if(status==='Shipped'&&order.status!=='Shipped') order.shippedAt=now;
  if(status==='Delivered'&&order.status!=='Delivered') order.receivedAt=now;
  if(status!=='Delivered') delete order.receivedAt;
  order.status=status; order.tracking=tracking;
}
export function syncAutoReceipts(now=Date.now()) {
  let changed=false, nextDue=Infinity;
  for(const order of state.orders) {
    if(order.backendId||order.status!=='Shipped') continue;
    if(!Number.isFinite(order.shippedAt)) {
      order.shippedAt=now;
      changed=true;
    }
    const due=order.shippedAt+AUTO_RECEIPT_DELAY;
    if(now>=due) {
      order.status='Delivered';
      order.receivedAt=due;
      changed=true;
    } else nextDue=Math.min(nextDue,due);
  }
  return {changed,nextDue};
}
export function rememberProduct(product,sku) {
  if(product?.status!=='Published') return;
  const selected=product.variants.find(variant=>variant.sku===sku);
  const previous=state.recentlyViewed??[];
  if(previous[0]?.id===product.id&&previous[0].sku===selected?.sku) return;
  state.recentlyViewed=[{id:product.id,sku:selected?.sku},...previous.filter(item=>item.id!==product.id)].slice(0,12);
}
export function buyerOrders() {
  return state.account?state.orders.filter(order=>order.email===state.account.email):[];
}
export function confirmBuyerReceipt(id) {
  const order=buyerOrders().find(o=>o.id===id);
  if(order?.status!=='Shipped') return 'This order is unavailable for receipt confirmation.';
  return updateOrder(order,'Delivered',order.tracking);
}
export function matching(query) {
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return state.products.filter(p=>{
    const text=[p.name,p.brand,categoryName(p.category),p.keywords,p.sku,...p.variants.flatMap(v=>[v.sku,v.name])].join(' ').toLowerCase();
    return p.status==='Published'&&terms.every(term=>text.includes(term));
  });
}
export function logSearch(query,count) {
  if (!query) return;
  const term=query.trim().toLowerCase();
  if (!term) return;
  if (!Object.hasOwn(adminState.searches,term)) Object.defineProperty(adminState.searches,term,{value:{count:0,misses:0},enumerable:true});
  const row=adminState.searches[term];
  row.count++; if (!count) row.misses++;
}
