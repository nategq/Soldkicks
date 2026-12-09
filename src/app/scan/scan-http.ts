const fallback:Record<number,string>={
  401:'Sign in again to continue.',
  403:'This request is not permitted. Reopen SmartScan from SoldKicks.',
  429:'Too many lookups. Wait a minute and try again.',
  500:'The scan service encountered an error. Try again shortly.',
  503:'The scan service is temporarily unavailable.',
};

export function scanHttpError(stage:string,status:number,body:unknown){
  const detail=body&&typeof body==='object'&&'error' in body&&typeof body.error==='string'
    ?body.error.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,200):'';
  return new Error(`${stage} (HTTP ${status}): ${detail||fallback[status]||'Could not complete this request.'}`);
}

export async function readScanJson<T>(response:Response,stage:string):Promise<T>{
  if(response.ok&&response.redirected&&response.url){
    const destination=new URL(response.url);
    if(destination.hostname==='vercel.com'||/^\/(?:auth\/)?(?:login|signin|sign-in)\/?$/.test(destination.pathname))
      throw new Error(`${stage}: Sign-in required. Sign in, then reopen SmartScan.`);
  }
  const data:unknown=await response.json().catch(()=>null);
  if(!response.ok)throw scanHttpError(stage,response.status,data);
  if(data===null||typeof data!=='object')throw new Error(`${stage} (HTTP ${response.status}): The scan service returned an unreadable response.`);
  return data as T;
}
