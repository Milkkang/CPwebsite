import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture,publicProduct,publicCategory,publicConfig,settle} from './browser-fixture.mjs';

test('product pages load and save independently while order email reports its own outage',async t=>{
 const account={id:'admin',email:'admin@example.invalid',verified:true};
 const row=publicProduct('QA-SKU',{name:'Fixture product'});
 const order={id:'order-id',number:'CVM-1044',createdAt:'2026-11-01T02:00:00Z',fulfilmentStatus:'Shipped',
  paymentStatus:'paid',total:575,items:[{sku:row.sku,name:row.name,option:'Standard',qty:1,price:575,image:row.image_url}]};
 let releaseEmail;
 const emailWait=new Promise(resolve=>{releaseEmail=resolve;});
 let emailDown=true,homepage={title:'Before',version:1},configWrites=0;
 const browser=browserFixture(t,'/admin/products',async(url,body)=>{
  switch(url.pathname){
   case '/api/auth/session':return Response.json({account,isAdmin:true,recoveryOnly:false});
   case '/api/admin/access':return Response.json({account,isAdmin:true});
   case '/api/admin/products':
    if(!body)return Response.json({products:[row]});
    assert.deepEqual(body,{sku:row.sku,version:1,fields:{
     name:'Updated fixture product',brand:'Fixture',category_id:'others',description:'Fixture description',
     status:'Published',featured:false,image_url:'https://example.invalid/new.jpg',r2_image_url:'https://example.invalid/new.jpg'
    }});
    Object.assign(row,body.fields,{version:2});
    return Response.json({product:row});
   case '/api/admin/categories':
   case '/api/categories':return Response.json({categories:[publicCategory]});
   case '/api/admin/orders':
   case '/api/orders':return Response.json({orders:[order]});
   case '/api/admin/email-jobs':
    if(emailDown){await emailWait;return Response.json({error:{message:'Email queue unavailable'}},{status:503});}
    return Response.json({jobs:[
     {id:'retryable',orderId:order.id,kind:'delivery',recipient:account.email,attempts:2,status:'failed'},
     {id:'excluded',orderId:order.id,kind:'delivery',recipient:account.email,attempts:1,status:'complained'}
    ]});
   case '/api/admin/config':
    if(body){configWrites++;homepage={content:body.content,version:2};return Response.json({homepage});}
    return Response.json({homepage,delivery:{version:1,shipping_cents:390,free_threshold_cents:5000},coupons:[]});
   case '/api/config':return Response.json({...publicConfig,homepage:homepage.content});
   case '/api/products':return Response.json({products:[row],pagination:{total:1,totalPages:1}});
   case '/api/shopping':return Response.json({cart:[],saved:[],recent:[]});
   default:throw Error('Unexpected '+url.pathname);
  }
 });
 const status={hidden:true},form={id:'product-editor',dataset:{id:row.sku},querySelectorAll:()=>[],
  querySelector(selector){return selector==='a.btn'?{getAttribute:()=>'/admin/products'}:status;}
 };
 let orderFormMounts=0,html='';
 Object.defineProperty(browser.app,'innerHTML',{get:()=>html,set(value){html=value;if(html.includes('id="order-editor"'))orderFormMounts++;}});
 const emailPanel={set outerHTML(value){html=html.replace(/<section class="panel" data-admin-email>[\s\S]*?<\/section>/,value);}};
 browser.app.querySelector=selector=>{
  if(selector==='#product-editor'&&html.includes('id="product-editor"'))return form;
  if(selector==='[data-admin-email]'&&html.includes('data-admin-email'))return emailPanel;
  return null;
 };
 const OriginalFormData=globalThis.FormData;
 t.mock.method(globalThis,'FormData',function FakeFormData(target){
  const data=new OriginalFormData();
  const entries=target===form?{sku:row.sku,name:'Updated fixture product',brand:'Fixture',category:'others',
   description:'Fixture description',status:'Published',image:'https://example.invalid/new.jpg'}:target.fields;
  for(const [key,value] of Object.entries(entries))data.set(key,value);
  return data;
 });
 await import('../dist/app.js');
 await settle();
 assert.match(browser.app.innerHTML,/Fixture product/);
 assert.deepEqual(browser.requests.map(request=>request.path).sort(),['/api/admin/categories','/api/admin/products','/api/auth/session']);
 browser.open('/admin/products/'+row.sku,true);await settle();
 assert.match(browser.app.innerHTML,/Save product/);
 browser.captureListeners.get('submit')({target:form,preventDefault(){},stopImmediatePropagation(){}});
 await settle();
 assert.equal(row.name,'Updated fixture product');
 assert.equal(browser.location.href,'https://cpvaluemart.com/admin/products');
 assert.equal(browser.requests.filter(request=>request.body?.sku===row.sku).length,1);
 assert.equal(browser.requests.some(request=>request.path==='/api/admin/email-jobs'),false);
 browser.open('/admin/orders',true);await settle();
 assert.match(browser.app.innerHTML,/CVM-1044/);
 assert.equal(browser.requests.some(request=>request.path==='/api/admin/email-jobs'),false);
 browser.open('/admin/orders/CVM-1044',true);await settle();
 assert.match(browser.app.innerHTML,/Fulfilment/);
 assert.match(browser.app.innerHTML,/Loading transactional email/);
 const mounted=orderFormMounts;
 releaseEmail();await settle();
 assert.equal(orderFormMounts,mounted);
 assert.match(browser.app.innerHTML,/Email queue unavailable[\s\S]*data-retry-admin="email-jobs"/);
 emailDown=false;
 await browser.click({retryAdmin:'email-jobs'});await settle();
 assert.equal(orderFormMounts,mounted);
 assert.match(browser.app.innerHTML,/data-resend-email="retryable"/);
 assert.doesNotMatch(browser.app.innerHTML,/data-resend-email="excluded"/);

 browser.open('/admin/homepage',true);await settle();
 const homepageForm={id:'homepage-form',fields:{eyebrow:'Fixture',title:'New <shop>\nSingapore',description:'',
  primaryLabel:'Browse',primaryPath:'javascript:alert(1)',secondaryLabel:'',secondaryPath:'/offers',categoryTitle:'Categories',categoryId:'others'}};
 const submitHomepage=()=>browser.documentListeners.get('submit')({target:homepageForm,preventDefault(){}});
 await submitHomepage();
 assert.equal(configWrites,0);
 homepageForm.fields.primaryPath='/shop';
 await submitHomepage();
 assert.equal(configWrites,1);
 assert.equal(homepage.content.title,'New <shop>\nSingapore');
 browser.open('/#/',true);await settle();
 assert.match(browser.app.innerHTML,/New &lt;shop&gt;<br>Singapore/);
 browser.open('/#/orders?view=receive&stage=shipped',true);await settle();
 assert.match(browser.app.innerHTML,/data-receive-order="CVM-1044"/);
 assert.equal(browser.requests.some(request=>request.path==='/api/orders/receipt'),false);
});
