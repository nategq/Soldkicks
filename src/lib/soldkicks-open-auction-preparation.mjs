// Non-financial host actions for an already frozen independent round only.
import {projectOpenAuctionObservation,readOpenAuctionObservationScope} from './soldkicks-open-auction-observation.mjs';

const path='/api/live/open-seller-auction/prepare';
const scopeSet=new WeakSet();
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const shapes={stage:'action,listingId,openingCents,roomId,roundId',retire:'action,roomId,roundId'};
const privacy={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Vary':'Origin, Cookie, Sec-Fetch-Site'};
const unavailable=()=>Response.json({state:'unavailable'},{status:404,headers:privacy});

export function readOpenAuctionPreparationScope(env=process.env){
  const mode=env.SOLDKICKS_OPEN_AUCTION_PREPARATION_MODE;
  if(!['staged-only','retire-only'].includes(mode))return null;
  const observation=readOpenAuctionObservationScope(env);
  if(!observation)return null;
  const x=Object.freeze({origin:observation.origin,canStage:mode==='staged-only'});
  scopeSet.add(x);return x;
}

async function readExactWrite(request){
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')??''))return null;
  const reader=request.body?.getReader();
  if(!reader)return null;
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let body='',size=0;
  try{
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>1024){await reader.cancel();return null;}
      body+=decoder.decode(value,{stream:true});
    }
    const row=JSON.parse(body+decoder.decode());
    if(!row||Array.isArray(row)||typeof row!=='object'||!Object.hasOwn(shapes,row.action)||
       Object.keys(row).sort().join(',')!==shapes[row.action]||!uuid(row.roomId)||!uuid(row.roundId)||
       (row.action==='stage'&&(!uuid(row.listingId)||!Number.isSafeInteger(row.openingCents)||
        row.openingCents<500||row.openingCents>1000000)))return null;
    return row;
  }catch{return null;}
  finally{reader.releaseLock();}
}

/**
 * @typedef {{actorId:string,roomId:string,roundId:string}} Target
 * @param {{scope?: object|null,viewer?: (()=>Promise<{id:string,emailVerified:boolean,isAnonymous:boolean}|null>)|null,
 * stage?: ((args:Target & {listingId:string,openingCents:number})=>Promise<unknown>)|null,
 * retire?: ((args:Target)=>Promise<boolean>)|null}} [ports]
 */
export function buildOpenAuctionPreparation({scope=null,viewer=null,stage=null,retire=null}={}){
  const enabled=scopeSet.has(scope)&&[viewer,stage,retire].every(fn=>typeof fn==='function');
  return async request=>{
    if(!enabled||request.method!=='POST')return unavailable();
    const url=new URL(request.url);
    if(url.pathname!==path||url.search||url.origin!==scope.origin||request.headers.get('origin')!==scope.origin||
       ![null,'same-origin'].includes(request.headers.get('sec-fetch-site')))return unavailable();
    const body=await readExactWrite(request);
    if(!body||body.action==='stage'&&!scope.canStage)return unavailable();
    try{
      const who=await viewer();
      if(!uuid(who?.id)||who.emailVerified!==true||who.isAnonymous!==false)return unavailable();
      const exact={actorId:who.id,roomId:body.roomId,roundId:body.roundId};
      if(body.action==='retire'){
        if(await retire(exact)!==true)return unavailable();
        return Response.json({state:'retired',roomId:exact.roomId,roundId:exact.roundId,paymentsEnabled:false},{headers:privacy});
      }
      const result=await stage({...exact,listingId:body.listingId,openingCents:body.openingCents});
      const x=projectOpenAuctionObservation(result,exact);
      if(!x||x.openingCents!==body.openingCents)return unavailable();
      return Response.json(x,{headers:privacy});
    }catch{return unavailable();}
  };
}
