import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture,publicProduct,publicCategory,publicConfig,settle} from './browser-fixture.mjs';

test('Purchase History persists repurchases, ignores a second click, and reconciles a lost response',async t=>{
 const buyer={id:'buyer',email:'buyer@example.invalid',verified:true};
 const product=publicProduct('REBUY-OK',{name:'Current product'});
 let quantity=2,mergeCount=0,loseResponse=false,release,staleRead;
 const hold=new Promise(resolve=>{release=resolve;});
 const order={id:'order-id',number:'CVM-1044',createdAt:'2026-11-30T02:00:00Z',fulfilmentStatus:'Delivered',
  paymentStatus:'paid',total:900,items:[
   {sku:'REBUY-OK',name:'Previous product',option:'One',qty:3,price:300},
   {sku:'REBUY-DRAFT',name:'Downlisted product',option:'One',qty:2,price:300},
   {sku:'REBUY-STOCK',name:'Low stock product',option:'One',qty:2,price:300}
  ]};
 const browser=browserFixture(t,'/#/orders?view=rate',async(url,body)=>{
  switch(url.pathname){
   case '/api/auth/session':return Response.json({account:buyer,isAdmin:false,recoveryOnly:false});
   case '/api/orders':return Response.json({orders:[order]});
   case '/api/categories':return Response.json({categories:[publicCategory]});
   case '/api/config':return Response.json(publicConfig);
   case '/api/offers':return Response.json({offers:[]});
   case '/api/addresses':return Response.json({addresses:[{id:'fixture',full_name:'Buyer',address_line:'Fixture Road',postal_code:'123456',is_default:true}]});
   case '/api/checkout/session':return Response.json({available:true,livePayment:false});
   case '/api/shopping':
    if(!body){
     const snapshot=Response.json({cart:[{sku:product.sku,quantity,product}],saved:[],recent:[]});
     if(staleRead){const wait=staleRead;staleRead=undefined;await wait;}
     return snapshot;
    }
    assert.deepEqual(body,{action:'merge',accountId:buyer.id,items:order.items.map(({sku,qty})=>({sku,quantity:qty}))});
    mergeCount++;await hold;
    quantity+=3;
    if(loseResponse)throw Error('Timed out after committing');
    return Response.json({merged:[{sku:product.sku,quantity}],skipped:[
     {sku:'REBUY-DRAFT',reason:'unavailable'},{sku:'REBUY-STOCK',reason:'quantity'}
    ]});
   default:throw Error('Unexpected '+url.pathname);
  }
 });
 await import('../dist/app.js');
 await settle();
 assert.equal(browser.location.hash,'#/orders');
 assert.match(browser.app.innerHTML,/Purchase History[\s\S]*data-repurchase="CVM-1044"/);
 assert.doesNotMatch(browser.app.innerHTML,/To Rate|Rate product|rating/);
 let releaseStale;
 staleRead=new Promise(resolve=>{releaseStale=resolve;});
 browser.windowListeners.get('pageshow')({persisted:true});await settle();
 const first=browser.click({repurchase:'CVM-1044'});
 await settle();
 await browser.click({repurchase:'CVM-1044'});
 assert.equal(mergeCount,1);
 release();await first;await settle();
 assert.equal(browser.location.hash,'#/cart');
 assert.match(browser.app.innerHTML,/Added to your basket[\s\S]*Previous product · One × 3/);
 assert.match(browser.app.innerHTML,/Skipped[\s\S]*Downlisted product[\s\S]*Low stock product/);
 assert.match(browser.app.innerHTML,/Current product[\s\S]*<span>5<\/span>[\s\S]*S\$28\.75/);
 releaseStale();await settle();
 assert.match(browser.app.innerHTML,/<span>5<\/span>/);
 browser.windowListeners.get('pageshow')({persisted:true});
 await settle();
 assert.match(browser.app.innerHTML,/<span>5<\/span>/);
 browser.open('/#/checkout',true);await settle();
 assert.match(browser.app.innerHTML,/Current product[\s\S]*Standard × 5/);
 browser.open('/#/orders',true);loseResponse=true;
 await browser.click({repurchase:'CVM-1044'});await settle();
 assert.equal(mergeCount,2);
 assert.equal(quantity,8);
 assert.match(browser.app.innerHTML,/Update could not be confirmed[\s\S]*Your basket shows the requested increase/);
 assert.match(browser.app.innerHTML,/<span>8<\/span>/);
});
