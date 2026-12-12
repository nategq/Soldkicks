import {admin,configured,validRequestOrigin} from '@/lib/server';
import {homeSellerExposureKey} from '@/lib/home-seller-exposure-token';
import {dailyExposureVisitor,decodeExposureToken,exposureKinds,telemetryAllowed} from '@/lib/home-seller-exposure-policy.mjs';

const empty=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
export const runtime='nodejs';

export async function POST(request:Request){
 const key=homeSellerExposureKey();
 if(!key||!configured()||!validRequestOrigin(request))return empty(404);
 if(!telemetryAllowed(request.headers))return empty(204);
 if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??''))return empty(400);
 const reader=request.body?.getReader();
 if(!reader)return empty(400);
 try{
  const chunks:Uint8Array[]=[];
  let size=0;
  for(;;){
   const {done,value}=await reader.read();if(done)break;
   size+=value.byteLength;if(size>800){await reader.cancel();return empty(413);}
   chunks.push(value);
  }
  let body;
  try{body=JSON.parse(Buffer.concat(chunks).toString());}catch{return empty(400);}
  if(!body||Object.keys(body).sort().join(',')!=='kind,token,visitor'||!exposureKinds.includes(body.kind))return empty(400);
  const card=decodeExposureToken(body.token,key);
  const day=new Date().toISOString().slice(0,10);
  const visitor=dailyExposureVisitor(body.visitor,key,day);
  if(!card||!visitor)return empty(400);
  const {error}=await admin().rpc('soldkicks_record_home_seller_exposure',{
   p_day:day,p_kind:body.kind,p_listing:card.listingId,p_seller:card.sellerId,p_visitor_hash:visitor,
  });
  return empty(error?503:204);
 }catch{return empty(503);}
 finally{reader.releaseLock();}
}
