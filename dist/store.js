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
  products:[],shoppingProducts:[],orders:[],cart:{},saved:[],recentlyViewed:[],account:null,coupon:'',
  settings:{shipping:390,threshold:5000},coupons:[]
};

function initialAdminState() {
  return {products:[],categories:[],searches:[],missedSearches:[],orders:[],archivedOrders:[],emailJobs:[],traffic:null,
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
export function matching(query) {
  const terms=query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return state.products.filter(p=>{
    const text=[p.name,p.brand,categoryName(p.category),p.keywords,p.sku,p.storeSku,...p.variants.flatMap(v=>[v.sku,v.name])].join(' ').toLowerCase();
    return p.status==='Published'&&terms.every(term=>text.includes(term));
  });
}
