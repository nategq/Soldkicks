import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';

const lifetime=15*60*1000;
const sign=(secret:string,value:string)=>createHmac('sha256',secret).update(value).digest('base64url');
export function scanClientKey(secret:string,address:string){
  return sign(secret,'public-smartscan-client:'+address);
}
type Claim={id:string;client:string;catalogId:string|null;exact:boolean;expires:number};
export function issueScanToken(secret:string,client:string,catalogId:string|null,exact:boolean,now=Date.now()){
  const claim:Claim={id:randomUUID(),client,catalogId,exact,expires:now+lifetime};
  const encoded=Buffer.from(JSON.stringify(claim)).toString('base64url');
  return encoded+'.'+sign(secret,'public-smartscan:'+encoded);
}
export function readScanToken(secret:string,token:string,client:string,now=Date.now()):Claim|null{
  const [encoded,mac,extra]=token.split('.');
  if(extra!==undefined||!encoded||!mac||!/^[A-Za-z0-9_-]{43}$/.test(mac))return null;
  const expected=sign(secret,'public-smartscan:'+encoded);
  if(!timingSafeEqual(Buffer.from(mac),Buffer.from(expected)))return null;
  try{
    const claim:Claim=JSON.parse(Buffer.from(encoded,'base64url').toString());
    return claim.client===client&&claim.expires>=now&&claim.expires<=now+lifetime?claim:null;
  }catch{return null;}
}
export function normalizeScanVector(vector:number[]){
  if(vector.length!==512||!vector.every(n=>Number.isFinite(n)&&Math.abs(n)<=100))return null;
  const magnitude=Math.hypot(...vector);
  return magnitude>0?vector.map(n=>n/magnitude):null;
}
export function safeReferencePath(path:unknown):path is string{
  return typeof path==='string'&&/^catalog\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:webp|jpg|jpeg|png)$/i.test(path);
}
export function scanMatchQuery(input:string){
  return input.trim().replace(/[^\p{L}\p{N} ./-]+/gu,' ').replace(/\s+/g,' ').trim().slice(0,64);
}
export async function boundedScanBody(request:Request,max:number){
  const reader=request.body?.getReader();
  if(!reader)return '';
  const chunks:Uint8Array[]=[];
  let length=0;
  while(true){
    const read=await reader.read();
    if(read.done)break;
    length+=read.value.length;
    if(length>max){void reader.cancel().catch(()=>{});return null;}
    chunks.push(read.value);
  }
  return Buffer.concat(chunks).toString();
}
