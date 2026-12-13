// In-process DOM and HTTP fixtures for the actual storefront event handlers.
export const settle=()=>new Promise(resolve=>setImmediate(resolve));
export function browserFixture(t,initial,respond){
 const documentListeners=new Map(),captureListeners=new Map(),windowListeners=new Map();
 let location;
 const open=(url,notify)=>{
  location=new URL(url,location?.href??'https://cpvaluemart.com');
  Object.assign(location,{assign:next=>open(next,true),replace:next=>open(next,true)});
  globalThis.location=location;
  if(notify)windowListeners.get('hashchange')?.();
 };
 const app={innerHTML:'',querySelector:()=>null,querySelectorAll:()=>[]};
 const dialog={open:false,close(){this.open=false;},contains:()=>false};
 const imageTitle={textContent:''};
 const image={dataset:{imageFallbacks:'[]'},removeAttribute(name){delete this[name];}};
 const imageDialog={...dialog,querySelector:selector=>selector==='h2'?imageTitle:selector==='img'?image:null};
 const toast={hidden:true,textContent:''};
 const history={
  state:null,
  pushState(state,_title,url){this.state=state;open(url,false);},
  replaceState(state,_title,url){this.state=state;open(url,false);}
 };
 const bucket=()=>({
  values:new Map(),
  get length(){return this.values.size;},
  key(index){return [...this.values.keys()][index];},
  getItem(key){return this.values.get(key)??null;},
  setItem(key,value){this.values.set(key,value);},
  removeItem(key){this.values.delete(key);}
 });
 const localStorage=bucket(),sessionStorage=bucket();
 const document={visibilityState:'visible',body:{classList:{toggle(){}}},
  getElementById:id=>({app,toast,dialog,'image-dialog':imageDialog}[id]??dialog),querySelectorAll:()=>[],
  addEventListener:(event,callback,capture)=>(capture?captureListeners:documentListeners).set(event,callback)
 };
 const window={addEventListener:(event,callback)=>windowListeners.set(event,callback),scrollTo(){}};
 for(const [name,value] of Object.entries({document,window,history,localStorage,sessionStorage,BroadcastChannel:undefined,location:undefined})){
  const previous=Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{value,configurable:true,writable:true});
  t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);
 }
 const requests=[];
 t.mock.method(globalThis,'fetch',async(path,options={})=>{
  const url=new URL(path,'https://cpvaluemart.com');
  const body=options.body?JSON.parse(options.body):undefined;
  requests.push({path:url.pathname,query:url.search,body});
  if(url.pathname==='/api/traffic')return Response.json({ok:true});
  return respond(url,body,options);
 });
 open(initial,false);
 return {app,dialog,imageDialog,imageTitle,image,toast,requests,localStorage,sessionStorage,open,documentListeners,captureListeners,windowListeners,
  get location(){return location;},
  click(dataset,button={dataset,disabled:false}){return documentListeners.get('click')({target:{closest:()=>button}});}
 };
}
export function publicProduct(sku,{name=sku,status='Published',quantity=10,stock=quantity}={}){
 return {sku,name,status,stock,brand:'Fixture',category_id:'others',price_cents:575,min_quantity:1,
  available_quantity:quantity,variant_name:'Standard',image_url:'https://example.invalid/item.jpg',version:1};
}
export const publicCategory={id:'others',name:'Others',icon:'+',color:'sage'};
export const publicConfig={delivery:[{country_code:'SG',shipping_cents:390,free_threshold_cents:5000}]};
