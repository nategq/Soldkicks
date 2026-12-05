import {createHmac,timingSafeEqual} from 'node:crypto';
import {issueScanToken,readScanToken} from './public-smartscan';
import {selectVisualCatalogMatch} from './smartscan-visual-policy';

const dimension=512;
const bandCount=8;
const bitsPerBand=9;
const masksByKey=new Map<string,Buffer[]>();
const validBand=/^[A-Za-z0-9_-]{14}$/;
const signature=(secret:string,message:string)=>createHmac('sha256',secret).update(message).digest('base64url');

export function smartScanCommunityEnabled(env:Record<string,string|undefined>=process.env){
  return (env.VERCEL_ENV==='preview'&&env.NEXT_PUBLIC_SUPABASE_URL==='https://uorfkmptxsgwdkezacyc.supabase.co')
    ||(env.VERCEL_ENV==='production'&&env.SMARTSCAN_COMMUNITY_LEARNING==='on'
      &&env.NEXT_PUBLIC_SUPABASE_URL==='https://aloahvgxogdhyflipppr.supabase.co');
}

// Similar frames share some keyed locality bands. The signed proof and database
// never contain the original image, original barcode pixels or full query vector.
export function visualFingerprintBands(secret:string,vector:readonly number[]){
  if(vector.length!==dimension||vector.some(value=>!Number.isFinite(value)))return [];
  // Do not retain the service credential in a global map.
  const cacheKey=signature(secret,'smartscan-mask-cache-v1');
  let masks=masksByKey.get(cacheKey);
  if(!masks){
    masks=Array.from({length:bandCount*bitsPerBand},(_,i)=>Buffer.concat(
      [0,1].map(j=>createHmac('sha256',secret).update('smartscan-mask-v1:'+i+':'+j).digest())));
    if(masksByKey.size>=2)masksByKey.clear();
    masksByKey.set(cacheKey,masks);
  }
  return Array.from({length:bandCount},(_,band)=>{
    let pattern=0;
    for(let bit=0;bit<bitsPerBand;bit++){
      const mask=masks[band*bitsPerBand+bit];
      let projection=0;
      for(let i=0;i<dimension;i++)projection+=vector[i]*((mask[i>>3]&(1<<(i%8)))?1:-1);
      if(projection>=0)pattern|=1<<bit;
    }
    return signature(secret,'smartscan-band-v1:'+band+':'+pattern).slice(0,14);
  });
}

export function issueVisualScanToken(secret:string,client:string,catalogId:string|null,bands:string[],now=Date.now()){
  const base=issueScanToken(secret,client,catalogId,false,now);
  const evidence=bands.join(',');
  return validBands(bands)?base+'~'+evidence+'~'+signature(secret,'smartscan-visual-proof-v1:'+base+':'+evidence):base;
}
function validBands(bands:string[]){
  return bands.length===bandCount&&new Set(bands).size===bandCount&&bands.every(band=>validBand.test(band));
}
export function readCommunityScanToken(secret:string,token:string,client:string,now=Date.now()){
  const [base,evidence,mac,extra]=token.split('~');
  const claim=readScanToken(secret,base,client,now);
  if(!claim||extra!==undefined)return null;
  if(evidence===undefined&&mac===undefined)return {...claim,bands:[] as string[]};
  if(!evidence||!mac||!/^[A-Za-z0-9_-]{43}$/.test(mac))return null;
  const expected=signature(secret,'smartscan-visual-proof-v1:'+base+':'+evidence);
  if(!timingSafeEqual(Buffer.from(mac),Buffer.from(expected)))return null;
  const bands=evidence.split(',');
  return claim.exact||!validBands(bands)?null:{...claim,bands};
}

export type VisualCandidate={catalog_id:string;similarity:number};
export type CommunitySignal={catalog_id:string;positives:number;negatives:number};
export function applyCommunityVisualRank(rows:readonly VisualCandidate[],signals:readonly CommunitySignal[],preview:boolean){
  const baseline=selectVisualCatalogMatch(rows,preview);
  const first=rows[0];
  if(!first||!signals.length)return baseline;
  const floor=preview?0.875:0.90;
  const counts=(row:VisualCandidate)=>signals.find(s=>s.catalog_id===row.catalog_id);
  const scored=rows.filter(row=>Number.isFinite(row.similarity)&&first.similarity-row.similarity<=0.075)
    .map(row=>{
      const s=counts(row);
      const positives=Math.max(0,s?.positives??0);
      const negatives=Math.max(0,s?.negatives??0);
      return {...row,positives,score:row.similarity+(positives>=3?Math.min(0.035,0.007*positives):0)
        -(negatives>=3?Math.min(0.034,0.006*negatives):0)};
    }).sort((a,b)=>b.score-a.score||b.similarity-a.similarity);
  const [top,runner]=scored;
  // Learning cannot propose a record outside the trusted visual candidate set or
  // convert a visual match to exact. A promoted alternative needs independently
  // validated support and must still pass the same raw visual similarity floor.
  if(!top||top.similarity<floor||top.score<floor)return null;
  if(top.catalog_id===baseline&&(!runner||top.score-runner.score>=0.04))return baseline;
  if(top.positives>=3&&(!runner||top.score-runner.score>=0.012))return top.catalog_id;
  return null;
}
