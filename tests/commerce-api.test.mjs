import {test} from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.mjs';

const env={SUPABASE_URL:'https://tfrfkvkjmaqnpxdhxumr.supabase.co',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fake',SUPABASE_SECRET_KEY:'sb_secret_fake',STRIPE_SECRET_KEY:'sk_test_fake',STRIPE_WEBHOOK_SECRET:'whsec_fake',TRANSACTIONAL_EMAIL_TEST_RECIPIENTS:'buyer@example.invalid'};
const userId='11111111-1111-4111-8111-111111111111',addressId='88888888-8888-4888-8888-888888888888',orderId='99999999-9999-4999-8999-999999999999';
const account={id:userId,email:'buyer@example.invalid',name:'Buyer',verified:true};
const cookie='__Host-cvm-session='+'a'.repeat(64);
const call=(path,data,{origin='https://cpvaluemart.com'}={})=>worker.fetch(new Request('https://cpvaluemart.com'+path,{method:data===undefined?'GET':'POST',headers:{Origin:origin,Cookie:cookie,...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})}),env);
async function mocked(handler,fn){const original=globalThis.fetch;globalThis.fetch=handler;try{await fn();}finally{globalThis.fetch=original;}}

test('checkout derives the order total on the server and creates only a Stripe test session',async()=>{
 let stripeForm,attached,member={...account,checkoutEmail:'pay@example.invalid'};
 await mocked(async(url,options)=>{
  if(String(url).includes('resolve_web_session'))return Response.json({account:member,isAdmin:false,recoveryOnly:false});
  if(String(url).includes('create_test_order'))return Response.json({id:orderId,number:'CVM-1000',payment_status:'pending',fulfilment_status:'Processing',tracking_number:'',subtotal_cents:1000,shipping_cents:390,discount_cents:50,total_cents:1340,created_at:new Date().toISOString(),items:[{product_name:'Dental floss',variant_name:'Unwaxed 50 m',image_url:'https://cdn.example.invalid/floss.jpg',unit_cents:250,quantity:3},{product_name:'Soap',variant_name:'Classic',image_url:'https://',unit_cents:250,quantity:1}]});
  if(String(url)==='https://api.stripe.com/v1/checkout/sessions'){
   assert.equal(options.headers.Authorization,'Bearer sk_test_fake');stripeForm=new URLSearchParams(options.body);
   return Response.json({id:'cs_test_123',url:'https://checkout.stripe.com/c/pay/cs_test_123',livemode:false});
  }
  if(String(url).includes('attach_test_checkout')){attached=JSON.parse(options.body);return Response.json(true);}
  throw Error('Unexpected request '+url);
 },async()=>{
  const response=await call('/api/checkout/session',{addressId,coupon:'WELCOME5',total:1,checkoutEmail:'ignored@example.invalid'});
  assert.equal(response.status,201);const body=await response.json();assert.equal(body.testMode,true);
  const row=(i,key)=>stripeForm.get('line_items['+i+']'+key);
  assert.equal(row(0,'[price_data][product_data][name]'),'Dental floss · Unwaxed 50 m × 3');
  assert.equal(row(0,'[price_data][unit_amount]'),'712');
  assert.match(row(0,'[price_data][product_data][description]'),/Discount −S\$0\.38/);
  assert.equal(row(0,'[price_data][product_data][images][0]'),'https://cdn.example.invalid/floss.jpg');
  assert.equal(row(1,'[price_data][product_data][images][0]'),null);
  assert.equal(row(1,'[price_data][unit_amount]'),'238');
  assert.equal(row(2,'[price_data][product_data][name]'),'Singapore delivery');
  assert.equal(row(2,'[price_data][unit_amount]'),'390');
  assert.equal([0,1,2].reduce((total,i)=>total+Number(row(i,'[quantity]'))*Number(row(i,'[price_data][unit_amount]')),0),1340);
  assert.match(stripeForm.get('custom_text[submit][message]'),/CVM-1000\n\nOrder summary\n\nSubtotal S\$10\.00\n\nDelivery S\$3\.90\n\nDiscount −S\$0\.50\n\nTotal S\$13\.40/);
  assert.equal(stripeForm.get('customer_email'),'pay@example.invalid');
  assert.equal(stripeForm.get('metadata[order_id]'),orderId);assert.equal(stripeForm.has('total'),false);
  assert.deepEqual(attached,{p_user:userId,p_order:orderId,p_session:'cs_test_123'});
  member=account;
  assert.equal((await call('/api/checkout/session',{addressId})).status,201);
  assert.equal(stripeForm.get('customer_email'),account.email);
 });
});

test('checkout availability and session creation use the same account restrictions',async()=>{
 const path='/api/checkout/session';
 let approved=false;
 let member={...account,email:'shopper@example.invalid'};
 await mocked(async(url,options)=>{
  if(String(url).includes('resolve_web_session'))return Response.json({account:member,isAdmin:false});
  assert.match(String(url),/is_checkout_tester$/);
  assert.deepEqual(JSON.parse(options.body),{p_user:userId});
  return Response.json(approved);
 },async()=>{
  assert.equal((await (await call(path)).json()).available,false);
  const denied=await call(path,{addressId});
  assert.equal(denied.status,403);
  assert.equal((await denied.json()).error.message,'Online ordering is currently unavailable.');
  approved=true;
  assert.equal((await (await call(path)).json()).available,true);
  member={...account,verified:false};
  assert.equal((await (await call(path)).json()).available,false);
  assert.equal((await call(path,{addressId})).status,403);
  member=account;
  assert.equal((await (await call(path)).json()).available,true);
 });
});

test('checkout rejects cross-site requests and missing test credentials before order creation',async()=>{
 await mocked(async url=>{if(String(url).includes('resolve_web_session'))return Response.json({account,isAdmin:false});throw Error('Unexpected network request');},async()=>{
  assert.equal((await call('/api/checkout/session',{addressId},{origin:'https://attacker.example'})).status,403);
  const original=env.STRIPE_SECRET_KEY;env.STRIPE_SECRET_KEY='sk_live_forbidden';
  assert.equal((await call('/api/checkout/session',{addressId})).status,503);env.STRIPE_SECRET_KEY=original;
 });
});

async function signedRequest(event){
 const raw=JSON.stringify(event),timestamp=Math.floor(Date.now()/1000);
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.STRIPE_WEBHOOK_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(timestamp+'.'+raw));
 const signature=[...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');
 return new Request('https://cpvaluemart.com/api/stripe/webhook',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':`t=${timestamp},v1=${signature}`},body:raw});
}
test('webhook verifies its signature, rejects live events and forwards only server payment fields',async()=>{
 const event={id:'evt_test_1',type:'checkout.session.completed',livemode:false,data:{object:{id:'cs_test_123',payment_status:'paid',payment_intent:'pi_test_1',amount_total:1340,currency:'sgd',metadata:{order_id:orderId}}}};let applied;
 await mocked(async(url,options)=>{if(String(url).includes('apply_test_payment_event')){applied=JSON.parse(options.body);return Response.json({duplicate:false,outcome:'paid'});}throw Error('Unexpected request');},async()=>{
  assert.equal((await worker.fetch(await signedRequest(event),env)).status,200);
  assert.deepEqual(applied,{p_event:'evt_test_1',p_type:'checkout.session.completed',p_livemode:false,p_order:orderId,p_session:'cs_test_123',p_intent:'pi_test_1',p_amount:1340,p_currency:'sgd'});
  const bad=new Request('https://cpvaluemart.com/api/stripe/webhook',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':'t=1,v1='+'0'.repeat(64)},body:JSON.stringify(event)});
  assert.equal((await worker.fetch(bad,env)).status,400);
  assert.equal((await worker.fetch(await signedRequest({...event,id:'evt_live',livemode:true}),env)).status,400);
 });
});

test('bulk shipping checks admin access and submits distinct orders in a single RPC',async()=>{
 const path='/api/admin/orders/bulk-ship';
 const orders=[
  {orderId,version:3,tracking:' COURIER-1 '},
  {orderId:addressId,version:4,tracking:'COURIER-2'}
 ];
 let isAdmin=false,conflict=false,calls=0;
 await mocked(async(url,options)=>{
  if(String(url).includes('resolve_web_session'))return Response.json({account,isAdmin});
  assert.match(String(url),/\/rpc\/admin_bulk_ship_orders$/);
  calls++;
  assert.deepEqual(JSON.parse(options.body),{p_actor:userId,p_orders:[
   {id:orderId,version:3,tracking:'COURIER-1'},{id:addressId,version:4,tracking:'COURIER-2'}
  ]});
  return conflict?Response.json({code:'40001'},{status:400}):Response.json(2);
 },async()=>{
  assert.equal((await call(path,{orders})).status,403);
  isAdmin=true;
  assert.equal((await call(path,{orders},{origin:'https://example.invalid'})).status,403);
  assert.equal((await call(path,{orders:[orders[0],orders[0]]})).status,400);
  assert.equal((await call(path,{orders:[{...orders[0],tracking:' '}]})).status,400);
  assert.equal(calls,0);
  const success=await call(path,{orders});
  assert.equal(success.status,200);
  assert.equal((await success.json()).shipped,2);
  conflict=true;
  const stale=await call(path,{orders});
  assert.equal(stale.status,409);
  assert.equal((await stale.json()).error.code,'VERSION_CONFLICT');
  assert.equal(calls,2);
 });
});

test('bulk delivery requires an admin and accepts versioned orders without tracking overrides',async()=>{
 const path='/api/admin/orders/bulk-deliver', orders=[{orderId,version:2,tracking:'ignored'}];
 let isAdmin=false,stale=false,calls=0;
 await mocked(async(url,options)=>{
  if(String(url).includes('resolve_web_session'))return Response.json({account,isAdmin});
  assert.match(String(url),/admin_bulk_deliver_orders$/);
  assert.deepEqual(JSON.parse(options.body),{p_actor:userId,p_orders:[{id:orderId,version:2}]});
  calls++;
  return stale?Response.json({code:'40001'},{status:400}):Response.json(1);
 },async()=>{
  assert.equal((await call(path,{orders})).status,403);
  isAdmin=true;
  assert.equal((await call(path,{orders},{origin:'https://example.invalid'})).status,403);
  assert.equal((await call(path,{orders:[...orders,...orders]})).status,400);
  const delivered=await call(path,{orders});
  assert.equal(delivered.status,200);
  assert.equal((await delivered.json()).delivered,1);
  stale=true;
  const conflict=await call(path,{orders});
  assert.equal(conflict.status,409);
  assert.equal((await conflict.json()).error.code,'VERSION_CONFLICT');
  assert.equal(calls,2);
 });
});

test('live checkout requires a compatible key and pilot access, and rejects a mismatched provider session',async()=>{
 const mode=env.STRIPE_CHECKOUT_MODE,secret=env.STRIPE_SECRET_KEY;
 env.STRIPE_CHECKOUT_MODE='live-pilot';
 let isAdmin=false,providerMode=false,created=0,released=0,attached=0;
 try{
  await mocked(async(url,options)=>{
   const path=new URL(url).pathname;
   if(path.endsWith('resolve_web_session'))return Response.json({account,isAdmin});
   if(path.endsWith('/orders'))return Response.json([]);
   if(path.endsWith('create_live_order')){created++;return Response.json({id:orderId,number:'CVM-2000',subtotal_cents:1000,shipping_cents:0,discount_cents:0,total_cents:1000,live_payment:true,items:[{product_name:'Soap',variant_name:'Classic',unit_cents:500,quantity:2}]});}
   if(path.endsWith('release_test_order')){released++;return Response.json(true);}
   if(path.endsWith('attach_test_checkout')){attached++;return Response.json(true);}
   assert.equal(path,'/v1/checkout/sessions');
   assert.equal(options.headers.Authorization,'Bearer rk_live_fake');
   return Response.json({id:'cs_live_fixture',url:'https://checkout.stripe.com/c/pay/cs_live_fixture',livemode:providerMode,amount_total:1000,currency:'sgd',client_reference_id:orderId});
  },async()=>{
   assert.equal((await call('/api/checkout/session',{addressId})).status,403);
   env.STRIPE_SECRET_KEY='rk_live_fake';
   assert.equal((await call('/api/checkout/session',{addressId})).status,403);
   isAdmin=true;
   assert.equal((await (await call('/api/checkout/session')).json()).available,true);
   assert.equal((await call('/api/checkout/session',{addressId})).status,503);
   providerMode=true;
   const response=await call('/api/checkout/session',{addressId});
   assert.equal(response.status,201);
   assert.equal((await response.json()).order.livePayment,true);
   assert.deepEqual([created,released,attached],[2,1,1]);
  });
 }finally{env.STRIPE_SECRET_KEY=secret;if(mode===undefined)delete env.STRIPE_CHECKOUT_MODE;else env.STRIPE_CHECKOUT_MODE=mode;}
});

test('checkout return resolves only the exact signed-in buyer session',async()=>{
 await mocked(async url=>{
  const link=new URL(url);
  if(link.pathname.endsWith('resolve_web_session'))return Response.json({account,isAdmin:false});
  assert.equal(link.searchParams.get('user_id'),'eq.'+userId);
  const session=link.searchParams.get('stripe_checkout_session_id');
  return Response.json(session==='eq.cs_live_owned'?[{id:orderId,order_number:2000,payment_status:'paid',live_payment:true}]:[]);
 },async()=>{
  assert.equal((await call('/api/checkout/status?session_id=cs_live_unowned')).status,404);
  assert.equal((await call('/api/checkout/status?session_id=cs_live_owned&session_id=cs_live_unowned')).status,404);
  const result=await (await call('/api/checkout/status?session_id=cs_live_owned')).json();
  assert.equal(result.orderNumber,'CVM-2000');assert.equal(result.paymentStatus,'paid');assert.equal(result.livePayment,true);
 });
});

test('checkout mode gates verified members and requires matching credentials before building an order',async()=>{
 const fixtures=[
  {name:'sandbox tester',mode:'sandbox',key:'sk_test_fixture',available:true,status:409,rpc:'create_test_order'},
  {name:'sandbox incompatible key',mode:'sandbox',key:'sk_live_fixture',available:true,status:503},
  {name:'sandbox non-tester',mode:'sandbox',key:'sk_test_fixture',email:'other@example.invalid',available:false,status:403},
  {name:'pilot regular member',mode:'live-pilot',key:'rk_live_fixture',available:false,status:403},
  {name:'pilot verified admin',mode:'live-pilot',key:'rk_live_fixture',admin:true,available:true,status:409,rpc:'create_live_order'},
  {name:'pilot incompatible key',mode:'live-pilot',key:'sk_test_fixture',admin:true,available:false,status:403},
  {name:'live verified member',mode:'live',key:'sk_live_fixture',available:true,status:409,rpc:'create_live_order'},
  {name:'live unverified member',mode:'live',key:'sk_live_fixture',verified:false,available:false,status:403},
  {name:'live incompatible key',mode:'live',key:'sk_test_fixture',available:false,status:403},
  {name:'live missing signing key',mode:'live',key:'sk_live_fixture',webhook:'',available:false,status:403},
  {name:'invalid mode',mode:'unsupported',key:'sk_live_fixture',available:false,status:403}
 ];
 const checkoutPath='/api/checkout/session';
 for(const fixture of fixtures){
  const runtime={...env,STRIPE_CHECKOUT_MODE:fixture.mode,STRIPE_SECRET_KEY:fixture.key,
   STRIPE_WEBHOOK_SECRET:fixture.webhook??env.STRIPE_WEBHOOK_SECRET};
  const invoke=(body)=>worker.fetch(new Request('https://cpvaluemart.com'+checkoutPath,{
   method:body?'POST':'GET',headers:{Cookie:cookie,Origin:'https://cpvaluemart.com','Content-Type':'application/json'},
   body:body?JSON.stringify(body):undefined
  }),runtime);
  const writes=[];
  await mocked(async(url,options)=>{
   const path=new URL(url).pathname;
   if(path.endsWith('/resolve_web_session'))return Response.json({
    account:{...account,email:fixture.email??account.email,verified:fixture.verified??true},isAdmin:fixture.admin??false
   });
   if(path.endsWith('/is_checkout_tester'))return Response.json(false);
   if(path.endsWith('/orders'))return Response.json([]);
   const match=/\/rpc\/(create_(?:test|live)_order)$/.exec(path);
   assert.ok(match,fixture.name+' unexpected request '+path);
   writes.push(match[1]);
   assert.deepEqual(JSON.parse(options.body),{p_user:userId,p_address:addressId,p_coupon:null});
   return Response.json({message:'CART_CHANGED'},{status:400});
  },async()=>{
   const status=await invoke();
   assert.equal(status.status,200,fixture.name);
   assert.equal((await status.json()).available,fixture.available,fixture.name);
   assert.equal((await invoke({addressId})).status,fixture.status,fixture.name);
   assert.deepEqual(writes,fixture.rpc?[fixture.rpc]:[],fixture.name);
  });
 }
});
