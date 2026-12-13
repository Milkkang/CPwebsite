import {repurchaseItems} from './repurchase.js';
import {productFileCsv} from './import-file.js';
import {auth,authRevision,authForms,adminGate,profilePanel,passwordPanel,addressesPanel,loadAddresses,deliveryAddresses,authRequest,submitAuth,signOut,refreshSession,setAuthListener} from './auth.js';
import {state,adminState,clearAdminState,findAdminProduct,reset,escape as e,totals,categories,imageUrl,rememberProduct} from './store.js';
import {href,home,shopFrame,catalog,detail,cart,checkout,account,orders,recentlyViewedPage,confirmation,allCategories,savedPage,offers,info,missing} from './shop.js';
import {adminPage,adminLoadStatus,adminEmailPanel,adminOrderSummary,canShipOrder,canDeliverOrder,couponEditor,exportData,exportRevenueReport,revenueDateError,prepareProductImport,refreshEditorPhotos} from './admin.js';
import {initProductEditing} from './product-editing.js';
import {listingFromApi,catalogRequest,catalogQuery,isNewProductView} from './catalog-client.js';
import {isAdminPath,isPublicCatalogPath,routePath,storefrontLocation,legacyCatalogDestination} from './storefront-routes.js';
import {trackTraffic} from './site-traffic.js';

const app=document.getElementById('app'), toast=document.getElementById('toast'), modal=document.getElementById('dialog');
const imageDialog=document.getElementById('image-dialog');
let lastPath='', lastProductView='', toastTimer, restoringPage=false;
let renderedAdminGate=null;
let storefront={key:'',data:null,error:null}, pendingStorefront='';
let storefrontDeliveryLoaded=false;
const adminRequests=new Map();
let homepageVersion=0,deliveryVersion=0,couponVersions=new Map();
let ordersOwner='';
let returnSession='',checkoutReturn,ordersRequest;
let checkoutAccess;
function loadCheckoutAccess(owner){
 const check={owner,available:null};
 checkoutAccess=check;
 authRequest('/api/checkout/session').then(data=>{check.available=data.available===true;check.livePayment=data.livePayment===true;check.pending=data.pending===true;})
  .catch(()=>{check.available=false;})
  .finally(()=>{if(checkoutAccess===check&&route().path==='/checkout')render();});
}
function mapOrder(row){return {id:row.number,backendId:row.id,version:row.version,createdAt:row.createdAt,date:new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Singapore',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(row.createdAt)),email:row.email??auth.account?.email??'',name:row.name??auth.account?.name??'',deliveryName:row.address?.name??'',address:row.address?.line??'',postal:row.address?.postal??'',status:row.fulfilmentStatus,tracking:row.tracking,
 items:row.items.map(item=>({productId:item.sku,sku:item.sku,name:item.name,option:item.option,image:item.image,price:item.price,qty:item.qty})),
 totals:{subtotal:row.subtotal,shipping:row.shipping,discount:row.discount,total:row.total},paymentStatus:row.paymentStatus,paidAt:row.paidAt,livePayment:row.livePayment===true};}
async function loadOrders(){
 const owner=auth.account?.id;
 if(!owner||auth.recoveryOnly||ordersRequest?.owner===owner)return;
 const request={owner,revision:authRevision()};ordersRequest=request;
 try{
  const result=await authRequest('/api/orders');
  if(ordersRequest===request&&authRevision()===request.revision){
   state.orders=result.orders.map(mapOrder);
  }
 }catch(error){if(ordersRequest===request)message(error.message);}
 finally{if(ordersRequest===request){ordersOwner=owner;ordersRequest=undefined;render();}}
}
async function refreshCheckoutReturn(sessionId){
 const owner=auth.account?.id;
 if(!owner||!sessionId||checkoutReturn)return;
 const result={status:'checking'};
 checkoutReturn=result;
 const active=()=>checkoutReturn===result&&auth.account?.id===owner;
 try{
  for(let attempt=0;attempt<15&&active();attempt++){
   const data=await authRequest('/api/checkout/status?'+new URLSearchParams({session_id:sessionId}));
   if(!active())return;
   if(data.paymentStatus!=='pending'){
    Object.assign(result,{status:data.paymentStatus,orderNumber:data.orderNumber,livePayment:data.livePayment===true});
    await Promise.allSettled([loadMemberShopping(),loadOrders()]);
    return;
   }
   await new Promise(resolve=>setTimeout(resolve,2000));
  }
  result.status='pending';
 }catch(error){result.status=error.code==='CHECKOUT_NOT_FOUND'?'unavailable':'error';}
 finally{if(active())render();}
}
const adminActive=revision=>revision===authRevision()&&auth.isAdmin&&!auth.recoveryOnly;
async function adminRequest(path,data,revision=authRevision()){
  if(!adminActive(revision))throw Error('Administrator access is required.');
  const result=await authRequest(path,data);
  if(!adminActive(revision))throw Error('The administrator session changed.');
  return result;
}
const adminResources={
  products:data=>{adminState.products=data.products.map(row=>listingFromApi(row,{admin:true}));},
  categories:data=>{adminState.categories=data.categories.map(row=>[row.id,row.name,row.icon??'',row.color??'sage']);},
  config:data=>{
    const {homepage,delivery,coupons}=data;
    adminState.settings={homepage:homepage?.content??{},shipping:delivery?.shipping_cents??0,threshold:delivery?.free_threshold_cents??0};
    homepageVersion=homepage?.version??0;deliveryVersion=delivery?.version??0;
    adminState.coupons=coupons.map(row=>({code:row.code,type:row.kind,amount:row.amount,min:row.minimum_cents,active:row.active}));
    couponVersions=new Map(coupons.map(row=>[row.code,row.version]));
  },
  orders:data=>{
    const orders=data.orders.map(row=>({...mapOrder(row),archivedAt:row.archivedAt}));
    adminState.orders=orders.filter(order=>!order.archivedAt);
    adminState.archivedOrders=orders.filter(order=>order.archivedAt);
  },
  'email-jobs':data=>{adminState.emailJobs=data.jobs;},
  search:data=>{
    adminState.searches=data.searches;
    adminState.missedSearches=data.missedSearches??[];
  },
  traffic:data=>{adminState.traffic=data.traffic;}
};
const adminPageResources=new Map([
  ['', ['orders','traffic']],['revenue',['orders']],['orders',['orders']],
  ['customers',['orders']],['products',['products','categories']],
  ['homepage',['config','products','categories']],['settings',['config']],['coupons',['config']],['search',['search']]
]);
function loadAdminResource(key,{refresh=false}={}){
  const revision=authRevision();
  if(!adminActive(revision))return;
  const current=adminRequests.get(key);
  if(current&&!refresh)return current.promise;
  const entry={status:'loading',error:''};
  adminRequests.set(key,entry);
  const active=()=>adminRequests.get(key)===entry&&adminActive(revision);
  entry.promise=adminRequest('/api/admin/'+key,undefined,revision).then(data=>{
    if(!active())return;
    adminResources[key](data);
    entry.status='ready';
  }).catch(error=>{
    if(!active())return;
    entry.status='error';entry.error=error.message;
    if(key==='traffic')adminState.traffic=null;
  }).finally(()=>{if(active())renderAdminResource(key);});
  return entry.promise;
}
function renderAdminResource(key){
  const [section,page='',id]=route().path.slice(1).split('/');
  if(section!=='admin')return;
  if(page==='orders'&&id){
    const order=adminState.orders.find(row=>row.id===id);
    if(key==='email-jobs'){
      const panel=app.querySelector('[data-admin-email]');
      if(panel&&order)panel.outerHTML=adminEmailPanel(order,adminRequests.get(key));
      return;
    }
    if(key==='products'){
      const summary=app.querySelector('[data-admin-order-summary]');
      const snapshot=order??adminState.archivedOrders.find(row=>row.id===id);
      if(summary&&snapshot)summary.innerHTML=adminOrderSummary(snapshot);
      return;
    }
  }
  if(adminPageResources.get(page)?.includes(key)||key==='products'&&['','orders'].includes(page))render();
}
function adminPageStatus(page,id){
  const resources=adminPageResources.get(page)??[];
  for(const key of resources)void loadAdminResource(key);
  if(['','orders'].includes(page)&&adminRequests.get('orders')?.status==='ready'){
    const orders=page==='orders'?[...adminState.orders,...adminState.archivedOrders]:
      adminState.orders.filter(order=>order.livePayment&&order.paymentStatus==='paid'&&order.status!=='Cancelled');
    const visible=id?orders.filter(order=>order.id===id):orders;
    if(visible.some(order=>order.items.some(item=>!imageUrl(item.image))))void loadAdminResource('products');
    if(page==='orders'&&id&&adminState.orders.some(order=>order.id===id))void loadAdminResource('email-jobs');
  }
  const required=resources.filter(key=>key!=='traffic');
  const failed=required.find(key=>adminRequests.get(key)?.status==='error');
  return {waiting:required.some(key=>adminRequests.get(key)?.status!=='ready'),failed,error:adminRequests.get(failed)?.error};
}
async function refreshAdminOrders(){
  const revision=authRevision();
  const {path}=route();
  if(path.startsWith('/admin/orders/')&&adminRequests.has('email-jobs'))void loadAdminResource('email-jobs',{refresh:true});
  else adminRequests.delete('email-jobs');
  await loadAdminResource('orders',{refresh:true});
  return adminActive(revision);
}
async function writeAdminProduct(sku,version,fields,stock) {
  const result=await adminRequest('/api/admin/products',{sku,version,fields,...(stock===undefined?{}:{stock})});
  const product=listingFromApi(result.product,{admin:true});
  rememberListings([product],{admin:true});
  return product;
}
function homepagePayload(values) {
  const text=name=>String(values.get(name)??'').trim();
  const fields=['eyebrow','title','description','primaryLabel','primaryPath','secondaryLabel','secondaryPath','categoryTitle'];
  const content=Object.fromEntries(fields.map(name=>[name,text(name)]));
  content.categoryIds=[...new Set(values.getAll('categoryId'))];
  content.heroProductIds=[...new Set(values.getAll('heroProductId').filter(Boolean))];
  const destinations=new Set(['/shop','/offers','/categories',...adminState.categories.map(([id])=>'/category/'+id)]);
  if(!content.title||!content.primaryLabel||!content.categoryTitle||
    !destinations.has(content.primaryPath)||!destinations.has(content.secondaryPath)||
    content.heroProductIds.length>3||content.heroProductIds.some(id=>findAdminProduct(id)?.status!=='Published')||
    content.categoryIds.some(id=>!adminState.categories.some(([key])=>key===id)))throw Error('Check the homepage text, categories and banner products.');
  return content;
}
const cents=value=>/^\d+(?:\.\d{1,2})?$/.test(String(value))?Math.round(Number(value)*100):NaN;
function productFormPayload(form,data) {
  const one=name=>String(data.get(name)??'').trim();
  if(!form.dataset.id&&!one('sku'))form.dataset.reference??=crypto.randomUUID().replaceAll('-','').toUpperCase();
  const sku=one('sku')||form.dataset.reference;
  const existing=findAdminProduct(form.dataset.id);
  if(form.dataset.id&&(!existing||existing.sku!==sku))throw Error('Product no longer exists.');
  const fields={name:one('name'),brand:one('brand'),category_id:one('category'),
    description:one('description'),status:one('status'),featured:data.has('featured')};
  if(!fields.name||!fields.brand||!adminState.categories.some(([id])=>id===fields.category_id))
    throw Error('Complete the product name, brand and category.');
  const image=one('image');
  if(!existing||image!==(existing.image??'')){
    if(!imageUrl(image))throw Error('Enter a valid HTTPS product image URL.');
    fields.image_url=fields.r2_image_url=image;
  }
  if(existing)return {sku,fields};
  const price=cents(one('variantPrice')),stock=Number(one('variantStock')),min=Number(one('variantMin'));
  const type=one('variantName');
  if(!type||!Number.isSafeInteger(price)||price<=0||price>9999900)throw Error('Enter a type and valid price.');
  if(!/^\d+$/.test(one('variantStock'))||!Number.isSafeInteger(stock)||stock>1000000||
    !Number.isSafeInteger(min)||min<1||min>100000)throw Error('Enter valid stock and minimum quantity.');
  Object.assign(fields,{variant_name:type,price_cents:price,min_quantity:min});
  return {sku,fields,stock};
}
const productEditing=initProductEditing({
  app,account:()=>auth.isAdmin&&!auth.recoveryOnly?auth.account?.id:undefined,
  render,goTo,writeProduct:writeAdminProduct,writePrices:rows=>adminRequest('/api/admin/import',{rows}),
  refreshProducts:async()=>{
    const revision=authRevision();
    await loadAdminResource('products',{refresh:true});
    if(!adminActive(revision)||adminRequests.get('products')?.status!=='ready')throw Error('Products could not be refreshed.');
  },
  fullPayload:productFormPayload,message
});
let shoppingRequest,shoppingLoading=false,shoppingRevision=-1;
async function loadMemberShopping(signal) {
  if(!auth.account||auth.recoveryOnly)return;
  const revision=authRevision();
  if(shoppingRequest?.revision===revision)return shoppingRequest.promise;
  const request={revision};
  request.promise=(async()=>{
    const result=await authRequest('/api/shopping',undefined,{signal});
    if(shoppingRequest!==request||authRevision()!==revision)return;
    state.cart=Object.fromEntries(result.cart.map(item=>[item.sku,item.quantity]));
    state.saved=result.saved;
    state.recentlyViewed=result.recent.map(sku=>({id:sku,sku}));
    const listings=new Map();
    for(const row of [...(result.savedProducts??[]),...(result.recentProducts??[]),...result.cart.map(item=>item.product)]){
      const listing=listingFromApi(row);
      listings.set(listing.id,listing);
    }
    state.shoppingProducts=[...listings.values()];
    shoppingRefreshRequired=false;
    render();
    return state.cart;
  })().finally(()=>{if(shoppingRequest===request)shoppingRequest=undefined;});
  shoppingRequest=request;
  return request.promise;
}
function reloadMemberShopping(signal){
  // A read that started before a mutation may have captured an older basket.
  shoppingRequest=undefined;
  return loadMemberShopping(signal);
}
async function syncShopping() {
  const revision=authRevision();
  if(!auth.account||auth.recoveryOnly)return;
  shoppingRevision=revision;shoppingLoading=true;
  try{await loadMemberShopping();}
  catch(error){if(authRevision()===revision){shoppingRefreshRequired=true;message(error.message);}}
  finally{if(authRevision()===revision){shoppingLoading=false;render();}}
}
async function setShoppingCart(sku,quantity) {
  if(auth.account&&!auth.recoveryOnly){
    await authRequest('/api/shopping',{action:'cart',sku,quantity});
    await reloadMemberShopping();
    return;
  }
  throw Error('Sign in to add products to your basket.');
}
function storefrontKey(path,params) { return path+'?'+params.toString(); }
function rememberListings(rows,{admin=false}={}) {
  const products=admin?adminState.products:state.products;
  for(const product of rows) {
    const index=products.findIndex(row=>row.id===product.id);
    if(index<0)products.push(product);else products[index]=product;
  }
}
function ensureStorefront(path,params) {
  const key=storefrontKey(path,params);
  if(storefront.key===key||pendingStorefront===key)return;
  pendingStorefront=key;
  const [section,id]=path.replace(/^\//,'').split('/');
  (async()=>{
    const [categoryResult,publicConfig]=await Promise.all([catalogRequest('/api/categories'),catalogRequest('/api/config')]);
    const categoryRows=categoryResult.categories;
    categories.splice(0,categories.length,...categoryRows.map(row=>[row.id,row.name,row.icon,row.color]));
    if(publicConfig.homepage)state.settings.homepage=publicConfig.homepage;
    const delivery=publicConfig.delivery?.find(row=>row.country_code==='SG');
    storefrontDeliveryLoaded=Boolean(delivery);
    if(delivery){state.settings.shipping=delivery.shipping_cents;state.settings.threshold=delivery.free_threshold_cents;}
    else if(['cart','checkout','delivery'].includes(section))throw Error('Delivery rates are currently unavailable. Please retry.');
    let data;
    if(section==='product') {
      const result=await catalogRequest('/api/products/'+encodeURIComponent(id));
      data={product:listingFromApi(result.product)};
      rememberListings([data.product]);
      const related=await catalogRequest(catalogQuery(new URLSearchParams('size=30'),data.product.category));
      data.related=related.products.map(listingFromApi).filter(row=>row.id!==data.product.id).slice(0,4);
      rememberListings(data.related);
    } else if(section==='categories'||section==='delivery') data={};
    else if(['cart','checkout','offers'].includes(section)){
      const offers=await catalogRequest('/api/offers');
      state.coupons=offers.offers.map(row=>({code:row.code,type:row.kind,amount:row.amount,min:row.minimum_cents,active:true}));
      if(state.coupon&&!state.coupons.some(coupon=>coupon.code===state.coupon)){state.coupon='';}
      data={};
    }
    else if(section==='' ) {
      const result=await catalogRequest('/api/products?size=30');
      data={products:result.products.map(listingFromApi),config:publicConfig};
      const missingHero=(publicConfig.homepage?.heroProductIds??[]).filter(sku=>!data.products.some(row=>row.id===sku)).slice(0,3);
      const hero=await Promise.allSettled(missingHero.map(sku=>catalogRequest('/api/products/'+encodeURIComponent(sku)).then(result=>listingFromApi(result.product))));
      data.products.push(...hero.filter(result=>result.status==='fulfilled').map(result=>result.value));
      rememberListings(data.products);
    } else {
      const category=section==='category'?id:'';
      const brandsQuery=new URLSearchParams();
      if(params.get('q'))brandsQuery.set('q',params.get('q'));
      if(category)brandsQuery.set('category',category);
      const searchPreview=params.get('preview')==='1';
      const [result,facets]=await Promise.all([
        catalogRequest(catalogQuery(params,category),{searchPreview}),catalogRequest('/api/brands?'+brandsQuery)
      ]);
      data={products:result.products.map(listingFromApi),pagination:result.pagination,brands:facets.brands};
      rememberListings(data.products);
    }
    if(pendingStorefront===key){storefront={key,data,error:null};pendingStorefront='';render();}
  })().catch(error=>{if(pendingStorefront===key){storefront={key,data:null,error};pendingStorefront='';render();}});
}
const storefrontFailure=error=>'<section class="empty" role="alert"><h2>Catalog unavailable</h2><p>'+e(error?.message||'Please retry.')+'</p><button class="btn outline" data-retry-catalog>Retry</button></section>';

function openImage(button) {
  const image=button.querySelector('img');
  if(!image) return;
  imageDialog.querySelector('h2').textContent=button.dataset.imagePreview;
  const preview=imageDialog.querySelector('img');
  preview.hidden=false;
  preview.dataset.imageFallbacks=image.dataset.imageFallbacks;
  imageDialog.querySelector('.photo-error').hidden=true;
  preview.src=image.getAttribute('src');
  imageDialog.showModal();
}
document.addEventListener('error',event=>{
  const img=event.target;
  if(!img.matches?.('img[data-image-fallbacks]')) return;
  const fallbacks=JSON.parse(img.dataset.imageFallbacks);
  const next=imageUrl(fallbacks.shift());
  img.dataset.imageFallbacks=JSON.stringify(fallbacks);
  if(next) {img.src=next;return;}
  const container=img.parentElement;
  container.querySelector('.photo-error').hidden=false;
  if(container.matches('button')) {img.remove();container.disabled=true;}
  else img.hidden=true;
},true);

const previousAdminRoutes=new Map([
  ['/admin/reports','/admin'],['/admin/media','/admin/products'],['/admin/inventory','/admin/products']
]);
const privateBuyerRoutes=new Set(['/cart','/orders','/saved','/recently-viewed','/confirmation']);
const isAdminLocation=()=>isAdminPath(storefrontLocation(location)[0]);
function route() {
  const [path,qs]=storefrontLocation(location);
  const admin=isAdminPath(path);
  const query=new URLSearchParams(qs);
  if(path==='/confirmation'){
    if(query.has('session_id')){
      const sessionId=query.get('session_id');
      const checkoutSession=/^cs_(?:test|live)_[A-Za-z0-9_]{1,200}$/.test(sessionId)?sessionId:'';
      history.replaceState({...history.state,checkoutSession},'','#/confirmation');
      return route();
    }
    const sessionId=history.state?.checkoutSession??'';
    if(returnSession!==sessionId){
      returnSession=sessionId;checkoutReturn=undefined;
    }
  }else{
    returnSession='';checkoutReturn=undefined;
  }
  const normalizedPath=admin?path.replace(/\/+$/,''):path;
  let destination=previousAdminRoutes.get(normalizedPath)??normalizedPath;
  let params=Object.fromEntries(query);
  const section='/'+path.replace(/^\//,'').split('/')[0];
  if(section==='/tracking') {
    destination='/orders';
    params={view:'receive',...(params.id?{id:params.id}:{})};
  } else if(privateBuyerRoutes.has(section)) {
    destination=section;
  }
  if(!state.account&&!auth.loading&&privateBuyerRoutes.has(destination)) {
    params={next:routePath(destination,params)};
    destination='/account';
  }
  const retiredRating=destination==='/orders'&&params.view==='rate';
  if(retiredRating)delete params.view;
  const legacyAdmin=admin&&location.hash.startsWith('#/');
  if(destination!==path||retiredRating||legacyAdmin) history.replaceState(history.state,'',href(destination,params));
  return {path:destination,params:new URLSearchParams(params)};
}
function returnAfterSignIn(next) {
  const [path,qs='']=next.split('?');
  if(path==='/confirmation'&&history.state?.checkoutSession){
    history.replaceState(history.state,'','#/confirmation');
    return render();
  }
  if(path==='checkout'||path==='/checkout') return navigate('/checkout');
  if(path==='/admin'&&auth.isAdmin)return navigate('/admin');
  if(/^\/product\/[A-Za-z0-9_-]{1,100}$/.test(path))return navigate(path,Object.fromEntries(new URLSearchParams(qs)));
  if(privateBuyerRoutes.has(path)) return navigate(path,Object.fromEntries(new URLSearchParams(qs)));
  navigate('/account');
}
function render({scroll=false,refreshProductEditor=false}={}) {
  state.account=auth.account&&!auth.recoveryOnly?auth.account:null;
  const {path,params}=route();
  const [key='',id='',object='']=path.replace(/^\//,'').split('/');
  const admin=key==='admin';
  const adminRecovery=admin&&params.get('mode')==='recover';
  const showAdminGate=admin&&(!auth.isAdmin||auth.recoveryOnly||adminRecovery);
  const adminStatus=admin&&!showAdminGate&&!restoringPage?adminPageStatus(id,object):null;
  if(!admin&&!restoringPage&&state.account){
    if(shoppingRevision!==authRevision())void syncShopping();
    const owner=state.account.id;
    if(['account','orders'].includes(key)&&owner!==ordersOwner&&ordersRequest?.owner!==owner)void loadOrders();
  }
  const pageRoute=routePath(path,params);
  if(!productEditing.beforeRender(pageRoute,auth.isAdmin&&!auth.recoveryOnly&&!showAdminGate&&!restoringPage?auth.account?.id:undefined,refreshProductEditor))return;
  const productView=key==='product'?path+'?'+(params.get('sku')??''):'';
  const publicCatalog=['','shop','search','categories','category','product','cart','checkout','delivery','offers'].includes(key);
  if(publicCatalog&&path!==lastPath&&storefront.key===storefrontKey(path,params))storefront={key:'',data:null,error:null};
  if(publicCatalog)ensureStorefront(path,params);
  const remote=publicCatalog&&storefront.key===storefrontKey(path,params)?storefront:null;
  if(key!=='cart') repurchaseResult=null;
  if(key!=='checkout'||checkoutAccess?.owner!==state.account?.id)checkoutAccess=undefined;
  let body='';
  if(restoringPage&&(admin||state.account))body='<section class="panel narrow"><p role="status">Checking your session…</p></section>';
  else if(publicCatalog&&!remote) body='<section class="empty" role="status"><h2>Loading catalog…</h2></section>';
  else if(publicCatalog&&remote.error) body=storefrontFailure(remote.error);
  else if((auth.loading&&privateBuyerRoutes.has(path))||(shoppingLoading&&['cart','checkout','saved','recently-viewed'].includes(key)))body='<section class="panel narrow"><h1>My account</h1><p role="status">Loading your shopping list…</p></section>';
  else if(shoppingRefreshRequired&&key==='checkout')body='<section class="panel narrow"><h1>Your basket</h1><p role="status">Refresh your basket to check the latest quantities.</p><button class="btn outline" data-retry-basket>Refresh basket</button></section>';
  else if(showAdminGate) body=adminGate(params);
  else if(admin) body=adminStatus?.waiting?adminLoadStatus(id,adminStatus):
    adminPage(id,object,params,id==='settings'?'<div class="narrow account-settings">'+passwordPanel()+'</div>':'',{
      email:adminRequests.get('email-jobs'),traffic:adminRequests.get('traffic')
    });
  else {
    switch(key) {
      case '': body=home(remote.data.products);break;
      case 'shop': case 'search': body=catalog(path,params,'',remote.data);break;
      case 'categories': body=allCategories();break;
      case 'category': body=categories.some(c=>c[0]===id)?catalog(path,params,id,remote.data):missing();break;
      case 'product': {
        const product=remote.data.product;
        if(isNewProductView(product,productView,lastProductView)){
          rememberProduct(product,params.get('sku'));
          if(auth.account&&!auth.recoveryOnly){
            const revision=authRevision();
            authRequest('/api/shopping',{action:'recent',sku:product.sku}).then(()=>{if(revision===authRevision())return reloadMemberShopping();}).catch(()=>{});
          }
        }
        lastProductView=productView;
        body=detail(product,params,remote.data.related);break;
      }
      case 'cart': body=cart(repurchaseResult,{refreshRequired:shoppingRefreshRequired});break;
      case 'checkout': {
        if(state.account&&!checkoutAccess)loadCheckoutAccess(state.account.id);
        if(checkoutAccess?.available&&deliveryAddresses()===null)queueMicrotask(loadAddresses);
        body=checkout(deliveryAddresses(),checkoutAccess?.available,{livePayment:checkoutAccess?.livePayment,pending:checkoutAccess?.pending});break;
      }
      case 'account': body=authForms(params)??(account(params)+'<div class="buyer-dashboard account-settings">'+profilePanel()+addressesPanel()+passwordPanel()+'</div>');break;
      case 'orders': body=orders(params);break;
      case 'recently-viewed': body=recentlyViewedPage();break;
      case 'confirmation':
        if(auth.account&&!auth.recoveryOnly&&returnSession)queueMicrotask(()=>refreshCheckoutReturn(returnSession));
        body=confirmation(params,returnSession?(checkoutReturn??{status:'checking'}):undefined);break;
      case 'saved': body=savedPage();break;
      case 'offers': body=offers();break;
      default: body=info(key);
    }
  }
  document.body.classList.toggle('admin-body',admin);
  const gate=showAdminGate?{route:pageRoute, account:auth.account?.id, body}:null;
  // Keep the form mounted when a background refresh leaves the route and session unchanged.
  if(!gate||gate.route!==renderedAdminGate?.route||gate.account!==renderedAdminGate.account||gate.body!==renderedAdminGate.body)
    app.innerHTML=admin?body:shopFrame(body,params.get('q')??'',{showDeliveryThreshold:storefrontDeliveryLoaded});
  renderedAdminGate=gate;
  if(!admin)trackTraffic('visit');
  const heading=app.querySelector('h1');
  document.title=(key&&heading?heading.textContent+' · ':'')+'CP Value Mart';
  if(scroll&&path!==lastPath) window.scrollTo(0,0);
  productEditing.afterRender();
  lastPath=path;
  if(!productView)lastProductView='';
}
function navigate(path,params={}) {
  goTo(href(path,params));
}
function goTo(destination) {
  const url=new URL(destination,location.href);
  if(location.href===url.href) render();
  else if(url.origin===location.origin&&isAdminPath(url.pathname)&&isAdminPath(location.pathname)){
    // Admin navigation keeps the product editor's drafts and list position in memory.
    history.pushState(null,'',url.href);
    renderNavigation();
  }else location.assign(url.href);
}
function redirectLegacyCatalog() {
  const destination=legacyCatalogDestination(location);
  if(!destination)return false;
  location.replace(destination);
  return true;
}
function message(text) {
  const inline=modal.open&&modal.querySelector('.modal-status');
  if(inline) {inline.textContent=text;inline.hidden=false;return;}
  toast.textContent=text; toast.hidden=false;
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>{toast.hidden=true;},3200);
}
function showModal(content) {
  modal.innerHTML='<button class="modal-close" type="button" data-close aria-label="Close dialog">×</button>'+content+'<p class="notice modal-status" role="status" hidden></p>';
  modal.showModal();
  modal.querySelector('input, select, [data-confirm-reset], [data-confirm-import]')?.focus();
}
const cleanParams = obj => Object.fromEntries(Object.entries(obj).filter(([,v])=>typeof v==='string'&&v.trim()).map(([k,v])=>[k,v.trim()]));
let csvToImport, repurchaseResult, repurchaseRun, shoppingRefreshRequired=false;

function updateOrderSelection(input) {
  const selectPage=app.querySelector('[data-select-page-orders]');
  const checkboxes=[...app.querySelectorAll('[data-select-order]')];
  if(input===selectPage)for(const checkbox of checkboxes)checkbox.checked=input.checked;
  const count=checkboxes.filter(checkbox=>checkbox.checked).length;
  selectPage.checked=count===checkboxes.length;
  selectPage.indeterminate=count>0&&count<checkboxes.length;
  app.querySelector('[data-order-selection]').textContent=count+' selected';
  app.querySelector('[data-open-bulk-order]').disabled=count===0;
}

document.addEventListener('submit', async event=>{
  const form=event.target;
  if(!form.id) return;
  event.preventDefault();
  const data=new FormData(form), f=Object.fromEntries(data);
  if(form.id.startsWith('auth-')) {
    const admin=isAdminLocation();
    const button=event.submitter??form.querySelector('button');if(button?.disabled)return;
    if(button)button.disabled=true;
    const status=form.querySelector('[data-auth-status]');if(status){status.hidden=false;status.textContent='Please wait…';}
    try {
      const result=await submitAuth(form,f);
      if(form.id==='auth-login'&&!admin)returnAfterSignIn(form.dataset.next??'');
      else if(form.id==='auth-password'){navigate(admin?'/admin':'/account');message(result.message);}
      else if(form.id==='auth-verify'){navigate('/account');message(result.recoveryOnly?'Choose your new password.':'Email verified. Sign in with your password.');}
      else if(form.id==='auth-profile')message('Account details saved.');
      else if(form.id==='auth-address')message('Address saved.');
      else if(status){status.hidden=false;status.textContent=result.message;}
      if(['auth-signup','auth-recover','auth-resend'].includes(form.id))form.querySelectorAll('input[type=password]').forEach(input=>input.value='');
    } catch(error){if(status?.isConnected){status.hidden=false;status.textContent=error.message;}else message(error.message);}
    finally {if(button?.isConnected)button.disabled=false;}
    return;
  }
  if(form.id==='bulk-order-form'){
    const shipping=form.dataset.action==='ship';
    const owner=auth.account?.id;
    const button=form.querySelector('button[type=submit]');
    if(button.disabled)return;
    const orders=[...form.querySelectorAll('[data-order-version]')].map(input=>({
      orderId:input.name,version:Number(input.dataset.orderVersion),...(shipping?{tracking:input.value.trim()}:{})
    }));
    if(shipping&&orders.some(order=>!order.tracking)){message('Enter a tracking number for each order.');return;}
    button.disabled=true;
    try{
      const result=await adminRequest('/api/admin/orders/bulk-'+(shipping?'ship':'deliver'),{orders});
      if(owner!==auth.account?.id||!auth.isAdmin)return;
      if(modal.contains(form))modal.close();
      if(!await refreshAdminOrders())return;
      const count=shipping?result.shipped:result.delivered;
      if(owner===auth.account?.id&&auth.isAdmin)message(count+(count===1?' order':' orders')+(shipping?' shipped.':' marked as delivered.'));
    }catch(problem){
      if(owner!==auth.account?.id||!auth.isAdmin)return;
      if(problem.code==='VERSION_CONFLICT'){
        if(!await refreshAdminOrders())return;
      }
      if(owner!==auth.account?.id||!auth.isAdmin||!modal.contains(form))return;
      if(problem.code==='VERSION_CONFLICT')modal.close();
      message(problem.message);
    }finally{button.disabled=false;}
    return;
  }
  if(isAdminLocation()) {try{await adminRequest('/api/admin/access');}catch(error){if(auth.isAdmin)await refreshSession();return;}}

  let error;
  switch(form.id) {
    case 'search-form': {
      const q=f.q.trim();
      navigate(q?'/search':'/shop',q?{q}:{});
      break;
    }
    case 'catalog-filters': case 'admin-filter':
      navigate(form.dataset.path,cleanParams(f)); break;
    case 'revenue-period-form':
      error=revenueDateError(f.from,f.to);
      if(!error) navigate('/admin/revenue',{range:'custom',from:f.from,to:f.to,metric:f.metric});
      break;
    case 'sales-year-form':
      navigate('/admin/revenue',{...Object.fromEntries(route().params),year:f.year});break;
    case 'add-to-cart':
      try{await setShoppingCart(form.dataset.sku,(state.cart[form.dataset.sku]||0)+Number(f.qty));trackTraffic('cart');render();message('Added to your basket.');}
      catch(problem){error=problem.message;}break;
    case 'coupon-form': {
      const code=f.code.trim().toUpperCase();
      const active=state.coupons.find(c=>c.code===code&&c.active);
      if(code&&!active) {error='This coupon is unavailable.';break;}
      if(code&&!totals(undefined,code).valid) {error='The basket does not meet the coupon minimum.';break;}
      state.coupon=code;render();message(code?'Coupon applied.':'Coupon cleared.');break;
    }
    case 'account-form':
      error='Use the secure sign-in form.';break;
    case 'checkout-pending-form': {
      const revision=authRevision();
      const button=event.submitter;if(!button||button.disabled)break;
      button.disabled=true;
      try{
        const result=await authRequest('/api/checkout/manage',{action:button.value});
        if(revision!==authRevision()||route().path!=='/checkout')return;
        if(result.checkoutUrl?.startsWith('https://checkout.stripe.com/')){location.assign(result.checkoutUrl);return;}
        if(result.cancelled){checkoutAccess=undefined;render();message('Checkout cancelled. Your basket is ready.');return;}
      }catch(problem){if(revision===authRevision())error=problem.message;}
      button.disabled=false;break;
    }
    case 'checkout-form': {
      const revision=authRevision();
      const button=event.submitter??form.querySelector('button');if(button)button.disabled=true;
      const status=form.querySelector('[data-checkout-status]');if(status){status.hidden=false;status.textContent='Opening Stripe checkout…';}
      try{const result=await authRequest('/api/checkout/session',{addressId:String(f.addressId),coupon:state.coupon||''});
        if(revision!==authRevision()||route().path!=='/checkout')return;
        if(typeof result.checkoutUrl!=='string'||!result.checkoutUrl.startsWith('https://checkout.stripe.com/'))throw Error('Checkout could not be verified.');
        location.assign(result.checkoutUrl);return;
      }catch(problem){if(revision!==authRevision())return;error=problem.message;if(problem.code==='CHECKOUT_PENDING'){checkoutAccess=undefined;render();}
        if(status){status.hidden=false;status.textContent=error;}if(button)button.disabled=false;}
      break;
    }
    case 'order-editor': {
      const order=adminState.orders.find(row=>row.id===form.dataset.order),shipItem=event.submitter?.name==='ship-item';
      if(!order?.backendId){error='Order not found.';break;}
      try{await adminRequest('/api/admin/orders',{orderId:order.backendId,version:order.version,status:shipItem?'Shipped':String(data.get('status')),tracking:String(data.get('tracking')??'').trim()});
        if(await refreshAdminOrders())message(shipItem?'Item shipped.':'Fulfilment saved.');}
      catch(problem){error=problem.message;}break;
    }
    case 'coupon-editor':
      try{const code=String(data.get('code')??'').trim().toUpperCase(),kind=String(data.get('type')??''),number=Number(data.get('amount'));
        const amount=kind==='fixed'?cents(data.get('amount')):kind==='percent'?number:0,minimum=cents(data.get('min'));
        if(!/^[A-Z0-9_-]{1,40}$/.test(code)||!['percent','fixed','shipping'].includes(kind)||!Number.isSafeInteger(amount)||amount<0||!Number.isSafeInteger(minimum)||minimum<0)throw Error('Check the coupon code and amount.');
        const result=await adminRequest('/api/admin/config',{action:'coupon',version:form.dataset.code?couponVersions.get(code):0,code,kind,amount,minimum,active:data.has('active')});
        couponVersions.set(code,result.coupon.version);modal.close();
        storefront={key:'',data:null,error:null};
        const revision=authRevision();await loadAdminResource('config',{refresh:true});
        if(adminActive(revision))message('Coupon saved.');}
      catch(problem){error=problem.message;}break;
    case 'homepage-form':
      try{const result=await adminRequest('/api/admin/config',{action:'homepage',version:homepageVersion,content:homepagePayload(data)});
        homepageVersion=result.homepage.version;adminState.settings.homepage=result.homepage.content;storefront={key:'',data:null,error:null};render();message('Homepage saved.');}
      catch(problem){error=problem.message;}break;
    case 'settings-form':
      try{const shipping=cents(data.get('shipping')),threshold=cents(data.get('threshold'));
        if(!Number.isSafeInteger(shipping)||!Number.isSafeInteger(threshold))throw Error('Enter valid delivery amounts.');
        const result=await adminRequest('/api/admin/config',{action:'delivery',version:deliveryVersion,shipping,threshold});
        deliveryVersion=result.delivery.version;adminState.settings.shipping=shipping;adminState.settings.threshold=threshold;storefront={key:'',data:null,error:null};render();message('Delivery settings saved.');}
      catch(problem){error=problem.message;}break;
  }
  if(error) message(error);
});
document.addEventListener('click', async event=>{
  if(event.button===0&&!event.defaultPrevented&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey&&isAdminPath(location.pathname)){
    const anchor=event.target.closest('a[href]');
    if(anchor&&(!anchor.target||anchor.target==='_self')&&!anchor.hasAttribute('download')){
      const url=new URL(anchor.href);
      if(url.origin===location.origin&&isAdminPath(url.pathname)){
        event.preventDefault();
        return goTo(url.href);
      }
    }
  }
  const button=event.target.closest('button');
  if(!button) return;
  const data=button.dataset;
  if('retryBasket' in data){try{await loadMemberShopping();}catch(error){message(error.message);}return;}
  if('authRetry'in data){await refreshSession();return;}
  if('signOut' in data){
    if(button.disabled)return;
    const admin=isAdminLocation();
    button.disabled=true;
    try{await signOut();navigate(admin?'/admin':'/account');message('Signed out.');}
    catch(error){button.disabled=false;message(error.message);}
    return;
  }
  if('retryAdmin'in data){
    if(!button.disabled&&Object.hasOwn(adminResources,data.retryAdmin)){
      button.disabled=true;void loadAdminResource(data.retryAdmin,{refresh:true});
    }
    return;
  }
  if('retryCatalog'in data){storefront={key:'',data:null,error:null};pendingStorefront='';render();return;}
  if('defaultAddress'in data){if(button.disabled)return;button.disabled=true;try{await authRequest('/api/addresses/'+data.defaultAddress,{action:'default'});await loadAddresses();message('Default delivery address saved.');}catch(error){button.disabled=false;message(error.message);}return;}
  if('deleteAddress'in data){try{await authRequest('/api/addresses/'+data.deleteAddress,{action:'delete'});await loadAddresses();}catch(error){message(error.message);}return;}
  if('openBulkOrder' in data){
    const shipping=data.openBulkOrder==='ship';
    const selected=new Set([...app.querySelectorAll('[data-select-order]:checked')].map(input=>input.value));
    const eligible=shipping?canShipOrder:canDeliverOrder;
    const orders=adminState.orders.filter(order=>selected.has(order.backendId)&&eligible(order));
    if(!orders.length)return;
    const fields=orders.map(order=>{
      const field=' name="'+e(order.backendId)+'" data-order-version="'+e(order.version)+'"';
      return shipping?'<label>'+e(order.id)+' tracking number<input'+field+
        ' value="'+e(order.tracking)+'" maxlength="120" autocomplete="off" required></label>':
        '<li>'+e(order.id)+'<input type="hidden"'+field+'></li>';
    }).join('');
    const action=shipping?'Mark as shipped':'Mark as delivered';
    showModal('<form id="bulk-order-form" data-action="'+(shipping?'ship':'deliver')+'" class="form-stack"><h2 id="dialog-title">'+
      action+'</h2>'+(shipping?fields:'<ul>'+fields+'</ul>')+'<button type="submit" class="btn primary">'+action+'</button></form>');
    if(!shipping)modal.querySelector('button[type=submit]').focus();
    return;
  }
  if(isAdminLocation()){try{await adminRequest('/api/admin/access');}catch(error){if(auth.isAdmin)await refreshSession();return;}}
  if('orderGroups' in data){for(const group of document.querySelectorAll('.order-date-group'))group.open=data.orderGroups==='expand';}
  else if('imagePreview' in data) openImage(button);
  else if('closeImage' in data) imageDialog.close();
  else if('save' in data) {
    const saved=state.saved.includes(data.save);
    if(auth.account&&!auth.recoveryOnly){try{const revision=authRevision();await authRequest('/api/shopping',{action:saved?'unsave':'save',sku:data.save});if(revision!==authRevision())return;await reloadMemberShopping();}catch(error){return message(error.message);}}
    else{
      const next=location.hash.slice(1)||(isPublicCatalogPath(location.pathname)?location.pathname+location.search:'/saved');
      return navigate('/account',{next});
    }
    render();
    [...document.querySelectorAll('[data-save]')].find(b=>b.dataset.save===data.save)?.focus({preventScroll:true});
    message(saved?'Removed from saved items.':'Added to saved items.');
  } else if('quickAdd' in data) {
    if(!auth.account||auth.recoveryOnly){navigate('/account',{next:'/cart'});message('Sign in to add products to your basket.');return;}
    const sku=data.quickAdd;
    let live;
    try{live=listingFromApi((await catalogRequest('/api/products/'+encodeURIComponent(sku))).product);rememberListings([live]);}
    catch(error){return message(error.message);}
    const row={product:live,variant:live.variants[0]};
    const current=state.cart[sku]??0;
    const added=Math.max(1,row.variant.min-current);
    try{await setShoppingCart(sku,current+added);}catch(error){return message(error.message);}
    trackTraffic('cart');render();
    [...document.querySelectorAll('[data-quick-add]')].find(b=>b.dataset.quickAdd===sku)?.focus({preventScroll:true});
    message('Added '+added+' × '+row.product.name+' ('+row.variant.name+') to your basket.');
  } else if('repurchase' in data) {
    if(button.disabled||repurchaseRun||!auth.account||auth.recoveryOnly||route().path!=='/orders')return;
    const order=state.orders.find(row=>row.id===data.repurchase);
    if(!order)return message('Order not found in your account.');
    const run={revision:authRevision(),owner:auth.account.id};
    const active=()=>repurchaseRun===run&&authRevision()===run.revision;
    repurchaseRun=run;button.disabled=true;
    try{
      const result=await repurchaseItems(order.items,run.owner,authRequest,()=>reloadMemberShopping(AbortSignal.timeout(10000)),active);
      if(!result)return;
      shoppingRefreshRequired=result.refreshFailed;
      repurchaseResult=result;
      navigate('/cart');
    }catch(error){if(active())message(error.message);}
    finally{if(repurchaseRun===run)repurchaseRun=undefined;button.disabled=false;}
  } else if('quantity' in data) {
    const sku=data.quantity;
    const qty=state.cart[sku]+Number(data.delta);
    try{await setShoppingCart(sku,qty);render();}catch(error){message(error.message);}
  } else if('remove' in data) {try{await setShoppingCart(data.remove,0);render();}catch(error){message(error.message);}}
  else if('resendEmail' in data) {
    if(button.disabled)return;button.disabled=true;
    try{await adminRequest('/api/admin/email-jobs',{action:'resend',jobId:data.resendEmail});
      const revision=authRevision();await loadAdminResource('email-jobs',{refresh:true});
      if(adminActive(revision))message('Email queued for delivery.');}
    catch(error){button.disabled=false;message(error.message);}return;
  }
  else if('receiveOrder' in data) {
    const order=state.orders.find(row=>row.id===data.receiveOrder);
    if(!order?.backendId)return;
    button.disabled=true;
    try{await authRequest('/api/orders/receipt',{orderId:order.backendId,version:order.version});await loadOrders();navigate('/orders',{view:'receive',stage:'delivered'});message('Receipt confirmed.');}
    catch(error){button.disabled=false;message(error.message);}
  } else if('copy' in data) {
    const code=data.copy;
    try {await navigator.clipboard.writeText(code);message('Copied '+code+'.');}
    catch {message('Use coupon code '+code+' in your basket.');}
  } else if('orderAction' in data) {
    const order=adminState.orders.find(row=>row.id===data.orderId);
    if(!order?.backendId)return;
    const restock=Boolean(document.getElementById('refund-restock')?.checked);
    if(!window.confirm(data.orderAction==='refund'?'Refund this '+(order.livePayment?'':'simulated ')+'payment and close the order'+(restock?' with stock returned?':' without returning stock?'):'Cancel this unpaid order?'))return;
    button.disabled=true;
    try{await adminRequest('/api/admin/order-actions',{orderId:order.backendId,version:order.version,action:data.orderAction,restock});adminRequests.delete('products');if(await refreshAdminOrders())message('Order updated.');}
    catch(error){message(error.message);button.disabled=false;}
  } else if('deleteCoupon' in data) {
    const code=data.deleteCoupon,version=couponVersions.get(code);
    if(button.disabled||!version||!window.confirm('Delete coupon '+code+'? The code will no longer work for new orders.'))return;
    button.disabled=true;
    try{
      await adminRequest('/api/admin/config',{action:'deleteCoupon',code,version});
      couponVersions.delete(code);
      adminState.coupons=adminState.coupons.filter(coupon=>coupon.code!==code);
      storefront={key:'',data:null,error:null};
      if(state.coupon===code){state.coupon='';}
      render();message('Coupon deleted.');
    }catch(error){button.disabled=false;message(error.message);}
  } else if('editCoupon' in data) showModal(couponEditor(data.editCoupon));
  else if(data.export==='revenue') {
    exportRevenueReport(route().params);
    message('Revenue report generated.');
  } else if('export' in data) exportData(data.export);
  else if('reset' in data) showModal('<div class="form-stack"><h2 id="dialog-title">Clear browser data?</h2><p>This clears the coupon entered in this tab. Your account shopping data stays saved.</p><button class="btn primary" data-confirm-reset>Clear browser data</button></div>');
  else if('confirmReset' in data) {reset();modal.close();render();message('Browser data cleared.');}
  else if('confirmImport' in data) {
    const pending=csvToImport,revision=authRevision();
    if(button.disabled||!pending)return;
    const active=()=>csvToImport===pending&&adminActive(revision);
    try {
      const products=prepareProductImport(pending.text);
      const rows=products.map(p=>({sku:p.sku,version:adminState.products.find(old=>old.sku===p.sku)?.version??0,stock:p.variants[0].stock,
       fields:{name:p.name,variant_name:p.variants[0].name,brand:p.brand,category_id:p.category,description:p.description,keywords:p.keywords,status:p.status,featured:p.featured,image_url:p.image,original_image_url:p.original,r2_image_url:p.r2,price_cents:p.variants[0].price,min_quantity:p.variants[0].min}}));
      button.disabled=true;
      const result=await adminRequest('/api/admin/import',{rows});
      if(!active())return;
      modal.close();await loadAdminResource('products',{refresh:true});
      if(active())message(result.count+' products imported.');
    } catch(error) {if(active()){button.disabled=false;message(error.message);}}
    finally{if(active())csvToImport=undefined;}
  } else if('close' in data) {csvToImport=undefined;modal.close();}
});
let editorPreviewTimer;
document.addEventListener('input',event=>{
  const {form,name}=event.target;
  if(form?.id!=='product-editor'||name!=='image') return;
  clearTimeout(editorPreviewTimer);
  editorPreviewTimer=setTimeout(()=>{if(form.isConnected) refreshEditorPhotos(form);},250);
});
document.addEventListener('change',async event=>{
  const input=event.target;
  if(input.form?.dataset.productEdit||input.form?.id==='product-editor')return;
  if('selectOrder' in input.dataset||'selectPageOrders' in input.dataset){updateOrderSelection(input);return;}
  if(input.form?.id==='checkout-form'&&input.name==='addressId'){
    for(const card of input.form.querySelectorAll('[data-checkout-address]'))card.hidden=card.dataset.checkoutAddress!==input.value;
    return;
  }
  if(isAdminLocation()){try{await adminRequest('/api/admin/access');}catch(error){if(auth.isAdmin)await refreshSession();return;}}
  if(input.id==='category-filter')goTo(input.value);
  if(input.form?.id==='catalog-filters'&&input.tagName==='SELECT') input.form.requestSubmit();
  if(input.form?.id==='admin-filter'&&['size','group','sort'].includes(input.name))input.form.requestSubmit();
  if(input.form?.id==='sales-year-form'&&input.name==='year')input.form.requestSubmit();
  if(input.id==='import-csv'&&input.files?.[0]) {
    const file=input.files[0];
    input.value='';
    if(file.size>2*1024*1024) {message('Use a CSV below 2 MB.');return;}
    try {
      const revision=authRevision();
      const csv=await productFileCsv(file);
      if(!adminActive(revision))return;
      csvToImport={text:csv};
      showModal('<div class="form-stack"><h2 id="dialog-title">Import products?</h2><p>'+e(file.name)+' will add products or update matching SKUs.</p><button type="button" class="btn primary" data-confirm-import>Import products</button></div>');
    } catch(error) {message(error.message||'The file could not be read.');}
  }
});
async function refreshVisiblePage(){
  storefront={key:'',data:null,error:null};
  await refreshSession();
  if(!productEditing.isEditing())adminRequests.clear();
  restoringPage=false;
  if(auth.account&&!auth.recoveryOnly&&!isAdminLocation()){
    loadMemberShopping().catch(()=>{});
    ordersOwner='';
  }
  render();
}
document.addEventListener('visibilitychange',()=>{
  if(document.visibilityState==='visible')void refreshVisiblePage();
});
window.addEventListener('pageshow',event=>{
  if(!event.persisted)return;
  restoringPage=true;render();void refreshVisiblePage();
});
function renderNavigation(){
  if(redirectLegacyCatalog())return;
  if(imageDialog.open)imageDialog.close();
  if(modal.open)modal.close();
  render({scroll:true});
}
window.addEventListener('hashchange',renderNavigation);
window.addEventListener('popstate',()=>{
  if(!location.hash&&isAdminPath(location.pathname))renderNavigation();
});
let lastAuthRevision=authRevision();
setAuthListener(()=>{
 const revision=authRevision();
 if(revision!==lastAuthRevision){
  lastAuthRevision=revision;
  returnSession='';checkoutReturn=undefined;checkoutAccess=undefined;
  repurchaseRun=undefined;repurchaseResult=null;shoppingRefreshRequired=false;
  state.orders=[];ordersOwner='';ordersRequest=undefined;
  state.cart={};state.saved=[];state.recentlyViewed=[];state.shoppingProducts=[];state.coupon='';
  shoppingRequest=undefined;shoppingLoading=false;
  clearAdminState();productEditing.clearSession();
  if(modal.open)modal.close();
  modal.innerHTML='';
  if(imageDialog.open)imageDialog.close();
  const imageTitle=imageDialog.querySelector?.('h2'),image=imageDialog.querySelector?.('img');
  if(imageTitle)imageTitle.textContent='';
  if(image){image.removeAttribute('src');image.dataset.imageFallbacks='[]';image.hidden=true;}
  clearTimeout(toastTimer);toast.textContent='';toast.hidden=true;
  csvToImport=undefined;
  adminRequests.clear();
  homepageVersion=0;deliveryVersion=0;couponVersions.clear();
 }
 render();
});
if(!redirectLegacyCatalog()){
  render();
  refreshSession();
}
