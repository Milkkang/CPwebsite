import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture,publicProduct,publicCategory,publicConfig,settle} from './browser-fixture.mjs';

test('admin sign-out drops private state and pending results before guest and member views',async t=>{
 const admin={id:'admin',email:'admin@example.invalid',verified:true};
 const buyer={id:'buyer',email:'buyer@example.invalid',verified:true};
 const publicRow=publicProduct('PUBLIC',{name:'Current public product',quantity:4,stock:15});
 const draft=publicProduct('DRAFT',{name:'Private draft',status:'Draft',quantity:3,stock:33});
 const searchTerm='private term & 茶';
 const previews=[];
 let account=admin,holdAdmin,releaseAdmin,holdCheckout;
 const browser=browserFixture(t,'/#/admin/products',async(url,body,options)=>{
  switch(url.pathname){
   case '/api/auth/session':return Response.json({account,isAdmin:account===admin,recoveryOnly:false});
   case '/api/auth/logout':account=null;return Response.json({ok:true});
   case '/api/auth/login':assert.equal(body.email,buyer.email);account=buyer;return Response.json({ok:true});
   case '/api/admin/products':
    if(holdAdmin){const wait=holdAdmin;holdAdmin=undefined;await wait;}
    return Response.json({products:[draft,publicRow]});
   case '/api/admin/categories':
   case '/api/categories':return Response.json({categories:[publicCategory]});
   case '/api/admin/config':return Response.json({homepage:{content:{title:'Private homepage'}},delivery:{shipping_cents:100,free_threshold_cents:9000},coupons:[{code:'PRIVATE'}]});
   case '/api/admin/orders':
   case '/api/orders':return Response.json({orders:[]});
   case '/api/admin/email-jobs':return Response.json({jobs:[]});
   case '/api/admin/search':return Response.json({
    searches:[{term:'popular term',searches:101,misses:0}],
    missedSearches:[{term:searchTerm,searches:30,misses:24,updated_at:'2026-12-12T17:12:00Z'}]
   });
   case '/api/admin/traffic':return Response.json({traffic:[{day:'2026-12-10',visit_sessions:50}]});
   case '/api/config':return Response.json(publicConfig);
   case '/api/addresses':return Response.json({addresses:[{id:'address',full_name:'Fixture',address_line:'Fixture Road',postal_code:'123456',is_default:true}]});
   case '/api/checkout/session':
    if(!body)return Response.json({available:true,livePayment:false});
    await holdCheckout;
    return Response.json({checkoutUrl:'https://checkout.stripe.com/c/pay/cs_test_delayed'});
   case '/api/offers':return Response.json({offers:[]});
   case '/api/products/PUBLIC':return Response.json({product:publicRow});
   case '/api/brands':return Response.json({brands:[publicRow.brand]});
   case '/api/products':
    if(options.headers?.['X-CVM-Search-Preview']==='1')previews.push(url.searchParams.get('q'));
    return Response.json({products:[publicRow],pagination:{total:1,totalPages:1,page:1,pageSize:30}});
   case '/api/shopping':return Response.json({cart:account===buyer?[{sku:'PUBLIC',quantity:2,product:publicRow}]:[],
    saved:account===buyer?['PUBLIC']:[],savedProducts:account===buyer?[publicRow]:[],
    recent:account===buyer?['PUBLIC']:[],recentProducts:account===buyer?[publicRow]:[]});
   default:throw Error('Unexpected '+url.pathname);
  }
 });
 browser.localStorage.setItem('cvm-preview-13m-20261118-v1',JSON.stringify({products:[draft],account:admin,cart:{DRAFT:9}}));
 browser.localStorage.setItem('cvm-preview-2026-v2','corrupted');
 browser.sessionStorage.setItem('cvm-product-draft:admin:DRAFT',JSON.stringify({values:{name:'Private draft'}}));
 await import('../dist/app.js');
 const {state,adminState}=await import('../dist/store.js');
 const {submitAuth}=await import('../dist/auth.js');
 await settle();
 assert.match(browser.app.innerHTML,/Private draft/);
 assert.equal(adminState.products.find(row=>row.sku==='DRAFT').variants[0].stock,33);
 assert.equal(browser.localStorage.length,0);
 assert.equal(browser.sessionStorage.getItem('cvm-product-draft:admin:DRAFT'),null);
 browser.open('/admin/search',true);await settle();
 const insight=browser.app.innerHTML;
 assert.match(insight,/Top searches with no results[\s\S]*private term &amp; 茶[\s\S]*80%[\s\S]*13 Dec 2026/);
 assert.match(insight,/Most searched terms[\s\S]*popular term/);
 const href=insight.match(/href="([^"]+)" target="_blank" rel="noopener" aria-label="View results for private/)[1].replaceAll('&amp;','&');
 assert.equal(new URLSearchParams(href.split('?')[1]).get('q'),searchTerm);
 browser.open(href,true);await settle();
 assert.match(browser.app.innerHTML,/Search results/);
 assert.match(browser.app.innerHTML,/name="preview" value="1"/);
 assert.deepEqual(previews,[searchTerm]);
 browser.open('/admin/products',true);await settle();
 holdAdmin=new Promise(resolve=>{releaseAdmin=resolve;});
 browser.documentListeners.get('visibilitychange')();await settle();
 browser.dialog.open=true;browser.dialog.innerHTML='Sensitive tracking';
 browser.imageDialog.open=true;browser.imageTitle.textContent='Private order image';
 browser.image.src='https://example.invalid/private.jpg';browser.image.dataset.imageFallbacks='["private"]';
 await browser.click({signOut:''});
 assert.equal(browser.dialog.innerHTML,'');
 assert.equal(browser.imageTitle.textContent,'');
 assert.equal(browser.image.src,undefined);
 assert.equal(browser.image.dataset.imageFallbacks,'[]');await settle();
 browser.open('/#/',true);await settle();
 assert.match(browser.app.innerHTML,/Current public product/);
 assert.doesNotMatch(browser.app.innerHTML,/Private draft|Private homepage/);
 releaseAdmin();await settle();
 assert.deepEqual(adminState.products,[]);
 assert.deepEqual(adminState.orders,[]);
 assert.deepEqual(adminState.coupons,[]);
 assert.deepEqual(adminState.searches,[]);
 assert.deepEqual(adminState.missedSearches,[]);
 assert.equal(adminState.traffic,null);
 assert.deepEqual(state.cart,{});
 await submitAuth({id:'auth-login'},{email:buyer.email,password:'synthetic'});
 browser.open('/#/cart',true);await settle();
 assert.match(browser.app.innerHTML,/Current public product[\s\S]*<span>2<\/span>/);
 assert.deepEqual(state.saved,['PUBLIC']);
 assert.deepEqual(state.recentlyViewed,[{id:'PUBLIC',sku:'PUBLIC'}]);
 browser.windowListeners.get('pageshow')({persisted:true});await settle();
 assert.deepEqual(state.cart,{PUBLIC:2});
 browser.open('/#/search?q=Current',true);await settle();
 assert.match(browser.app.innerHTML,/Current public product/);
 browser.open('/product/PUBLIC',true);await settle();
 assert.match(browser.app.innerHTML,/Current public product/);
 assert.equal(state.products.find(row=>row.sku==='PUBLIC').variants[0].stock,4);
 let releaseCheckout;
 holdCheckout=new Promise(resolve=>{releaseCheckout=resolve;});
 browser.open('/#/checkout',true);await settle();
 const OriginalFormData=globalThis.FormData;
 const form={id:'checkout-form',querySelector:()=>null};
 t.mock.method(globalThis,'FormData',function MockFormData(){
  const data=new OriginalFormData();data.set('addressId','address');return data;
 });
 const submitting=browser.documentListeners.get('submit')({target:form,preventDefault(){}});
 await settle();
 assert.ok(browser.requests.some(request=>request.path==='/api/checkout/session'&&request.body));
 await browser.click({signOut:''});
 releaseCheckout();await submitting;
 assert.equal(browser.location.hostname,'cpvaluemart.com');
 assert.equal(browser.localStorage.length,0);
 assert.equal(browser.requests.some(row=>row.path==='/catalog.js'||row.body?.action==='merge'),false);
});

test('a browser denying access to storage still initializes the storefront store',async t=>{
 const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
 Object.defineProperty(globalThis,'localStorage',{configurable:true,get(){throw Error('Storage blocked');}});
 t.after(()=>previous?Object.defineProperty(globalThis,'localStorage',previous):delete globalThis.localStorage);
 const {state,reset}=await import('../dist/store.js?storage-disabled');
 assert.deepEqual(state.products,[]);
 assert.deepEqual(state.cart,{});
 assert.doesNotThrow(reset);
});
