import {ApiError} from './catalog-api.mjs';
import {bodyJSON,db,hash,isAllowedOrigin} from './auth-api.mjs';

const sources=['Direct / unknown','Internal','Other','google','bing','facebook','instagram','tiktok','shopee','whatsapp','youtube'];
const entries=['Home','Product','Category','Guide','Search','Cart','Other'];

function deviceType(ua){
 if(!ua)return 'Unknown';
 if(/bot|crawler|spider|preview|slurp/i.test(ua))return 'Likely bot';
 if(/ipad|tablet|android(?!.*mobile)/i.test(ua))return 'Tablet';
 if(/mobile|iphone|ipod/i.test(ua))return 'Mobile';
 return 'Desktop / other';
}

export async function recordTraffic(request,env){
 if(request.method!=='POST')throw new ApiError(405,'METHOD_NOT_ALLOWED','Method not allowed.');
 if(!isAllowedOrigin(request))throw new ApiError(403,'INVALID_ORIGIN','Reload this page before trying again.');
 if(new URL(request.url).search)throw new ApiError(400,'INVALID_INPUT','Invalid traffic request.');
 const data=await bodyJSON(request,256);
 const detailed=data.event==='visit' && sources.includes(data.source) && entries.includes(data.entry);
 if(Object.keys(data).length!==(detailed?3:1)||!['visit','cart'].includes(data.event))throw new ApiError(400,'INVALID_INPUT','Invalid traffic event.');
 const key=await hash(env.SUPABASE_SECRET_KEY+'|traffic|'+(request.headers.get('CF-Connecting-IP')??'unknown'));
 const limited=await db(env,'rpc/consume_auth_limit',{method:'POST',body:{p_key:key,p_limit:100,p_seconds:60}});
 if(limited.data!==true)throw new ApiError(429,'TOO_MANY_EVENTS','Traffic limit reached.');
 const country=request.cf?.country;
 await db(env,'rpc/record_traffic_details',{method:'POST',body:{
  p_event:data.event,p_country:/^[A-Z]{2}$/.test(country)&&country!=='XX'?country:'Unknown',
  p_device:deviceType(request.headers.get('User-Agent')),
  p_source:data.source??'Unknown',p_entry:data.entry??'Unknown'
 }});
 return {data:{recorded:true},status:202};
}
