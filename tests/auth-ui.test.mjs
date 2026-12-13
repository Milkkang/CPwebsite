import {test} from 'node:test';
import assert from 'node:assert/strict';
import {browserFixture,settle} from './browser-fixture.mjs';

test('expired verification link is removed and the resend form remains reachable',async()=>{
 globalThis.localStorage={getItem:()=>null,removeItem(){},setItem(){}};
 globalThis.location=new URL('https://cpvaluemart.com/auth/confirm?token_hash='+'a'.repeat(64)+'&type=email');
 globalThis.history={replaceState(_a,_b,url){globalThis.location=new URL(url,'https://cpvaluemart.com');}};
 globalThis.BroadcastChannel=undefined;
 const {auth,authForms,submitAuth}=await import('../dist/auth.js');auth.loading=false;
 assert.equal(globalThis.location.search,'');assert.equal(globalThis.location.href.includes('token_hash'),false);
 assert.ok(authForms(new URLSearchParams('mode=verify')).includes('Verify my email'));
 const original=globalThis.fetch;
 globalThis.fetch=async()=>Response.json({error:{code:'INVALID_LINK',message:'This link is invalid or has expired.'}},{status:400});
 try{await assert.rejects(()=>submitAuth({id:'auth-verify'},{}));}finally{globalThis.fetch=original;}
 assert.ok(globalThis.location.hash.includes('mode=invalid'));
 const body=authForms(new URLSearchParams('mode=resend'));
 assert.ok(body.includes('Resend verification email'));assert.equal(body.includes('Verify my email'),false);
});

test('address list labels the default and offers selection only for other addresses',async()=>{
 const {auth,loadAddresses,addressesPanel}=await import('../dist/auth.js');auth.account={id:'fixture-owner'};
 const original=globalThis.fetch;
 globalThis.fetch=async()=>Response.json({addresses:[
  {id:'address-a',full_name:'First',address_line:'Test A',postal_code:'000001',is_default:true},
  {id:'address-b',full_name:'Second',address_line:'Test B',postal_code:'000002',is_default:false}
 ]});
 try{await loadAddresses();}finally{globalThis.fetch=original;}
 const html=addressesPanel();assert.equal(html.split('>Default</strong>').length-1,1);
 assert.equal(html.includes('data-default-address="address-a"'),false);assert.ok(html.includes('data-default-address="address-b"'));
 assert.ok(html.includes('>Set default</button>'));assert.equal(html.includes('Press +'),false);
});

test('the storefront footer has no admin shortcut, including for administrator profiles',async()=>{
 const {auth,profilePanel}=await import('../dist/auth.js');
 const {shopFrame}=await import('../dist/shop.js');
 const previous={...auth};
 try{
  Object.assign(auth,{account:{name:'QA Admin'},isAdmin:true});
  const html=shopFrame(profilePanel());
  assert.match(html,/id="auth-profile"/);
  assert.doesNotMatch(html,/href="(?:\/#|#)?\/admin(?:[/?"])/);
  assert.doesNotMatch(shopFrame(''),/href="(?:\/#|#)?\/admin(?:[/?"])/);
 }finally{Object.assign(auth,previous);}
});

test('admin sign-in and recovery render directly and allow a buyer to switch accounts',async()=>{
 const {auth,adminGate,passwordPanel,submitAuth}=await import('../dist/auth.js');
 const {adminPage}=await import('../dist/admin.js');
 const previous={...auth}, original=globalThis.fetch;
 try{
  Object.assign(auth,{account:null,isAdmin:false,recoveryOnly:false,loading:false,error:''});
  const login=adminGate(new URLSearchParams());
  assert.match(login,/id="auth-login"/);
  assert.match(login,/href="\/admin\?mode=recover"/);
  assert.match(adminGate(new URLSearchParams('mode=recover')),/id="auth-recover"[\s\S]*href="\/admin"/);
  Object.assign(auth,{account:{id:'buyer'}});
  globalThis.fetch=async()=>Response.json({error:{code:'SIGN_IN_FAILED',message:'Incorrect password'}},{status:401});
  await assert.rejects(submitAuth({id:'auth-login'},{email:'fixture@example.invalid',password:'invalid'}),/Incorrect password/);
  const denied=adminGate(new URLSearchParams());
  assert.match(denied,/does not have administrator access[\s\S]*data-sign-out/);
  assert.doesNotMatch(denied,/id="auth-login"/);
  assert.match(adminPage('settings','',new URLSearchParams(),passwordPanel()),/Change password[\s\S]*name="currentPassword"/);
 }finally{Object.assign(auth,previous);globalThis.fetch=original;}
});

test('the clean Admin URL stays on the dashboard after sign-in and supports legacy links',async t=>{
 const account={id:'admin-fixture',email:'admin@example.invalid',verified:true};
 let signedIn=false;
 const browser=browserFixture(t,'/admin',async url=>{
  switch(url.pathname){
   case '/api/auth/session':
    return Response.json({account:signedIn?account:null,isAdmin:signedIn,recoveryOnly:false});
   case '/api/auth/login':
    signedIn=true;return Response.json({ok:true});
   case '/api/auth/logout':
    signedIn=false;return Response.json({ok:true});
   case '/api/admin/orders':return Response.json({orders:[]});
   case '/api/admin/config':return Response.json({homepage:{},delivery:{},coupons:[]});
   case '/api/admin/traffic':return Response.json({});
   default:throw Error('Unexpected '+url.pathname);
  }
 });
 let html='',form;
 Object.defineProperty(browser.app,'innerHTML',{
  get:()=>html,
  set(value){
   html=value;
   const id=html.match(/<form id="(auth-login|auth-recover)"/)?.[1];
   form=id?{id,dataset:{},querySelector:()=>null,email:'',password:''}:null;
  }
 });
 const OriginalFormData=globalThis.FormData;
 t.mock.method(globalThis,'FormData',function FakeFormData(target){
  const data=new OriginalFormData();
  data.set('email',target.email);
  data.set('password',target.password);
  return data;
 });
 await import('../dist/app.js');
 await settle();
 assert.equal(form.id,'auth-login');
 form.email=account.email;
 form.password='test-only-password';
 browser.documentListeners.get('visibilitychange')();
 await settle();
 assert.equal(form.email,account.email);
 assert.equal(form.password,'test-only-password');

 await browser.documentListeners.get('submit')({target:form,preventDefault(){}});
 await settle();
 assert.equal(browser.location.href,'https://cpvaluemart.com/admin');
 assert.match(html,/aria-label="Admin"/);
 assert.match(html,/href="\/admin\/settings"/);

 let handled=false;
 const settings={href:'https://cpvaluemart.com/admin/settings',target:'',hasAttribute:()=>false};
 await browser.documentListeners.get('click')({
  button:0,target:{closest:selector=>selector==='a[href]'?settings:null},
  preventDefault(){handled=true;}
 });
 assert.equal(handled,true);
 assert.equal(browser.location.pathname,'/admin/settings');
 await settle();
 assert.match(html,/Change password/);
 browser.open('/admin',false);
 browser.windowListeners.get('popstate')();
 assert.match(html,/Overview/);

 await browser.click({signOut:''});
 assert.equal(browser.location.href,'https://cpvaluemart.com/admin');
 assert.equal(form.id,'auth-login');

 browser.open('/#/admin?mode=recover',true);
 assert.equal(browser.location.href,'https://cpvaluemart.com/admin?mode=recover');
 assert.equal(form.id,'auth-recover');
 form.email='recovery@example.invalid';
 browser.documentListeners.get('visibilitychange')();
 await settle();
 assert.equal(form.email,'recovery@example.invalid');

 browser.open('/#/admin/products?sort=price&page=2',true);
 assert.equal(browser.location.href,'https://cpvaluemart.com/admin/products?sort=price&page=2');
 assert.equal(form.id,'auth-login');
});
