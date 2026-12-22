// Narrow resilience for the published-release cache, never a provider request.
export const homepageLookupTimeoutMs=6000;
export function isTransientHomepageLookupError(error:unknown){
  if(!error||typeof error!=='object')return false;
  const e=error as {name?:unknown;code?:unknown;message?:unknown;status?:unknown};
  // Permission, schema and input failures are not retried as transient failures.
  if(typeof e.code==='string'&&e.code&&
    !['57014','PGRST000','PGRST001','PGRST002','PGRST003','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EAI_AGAIN'].includes(e.code))return false;
  if(typeof e.status==='number'&&[401,403,404,429].includes(e.status))return false;
  if(typeof e.code==='string'&&['57014','PGRST000','PGRST001','PGRST002','PGRST003','ETIMEDOUT','ECONNRESET','ECONNREFUSED','EAI_AGAIN'].includes(e.code))return true;
  if(e.name==='AbortError'||e.name==='TimeoutError')return true;
  if(typeof e.status==='number'&&[502,503,504].includes(e.status))return true;
  return typeof e.message==='string'&&/\b(?:aborterror|timeouterror|operation was aborted|timed? ?out|timeout|fetch failed|connection reset|network error|econnreset)\b/i.test(e.message);
}
export async function withHomepageLookup<T>(read:(signal:AbortSignal)=>Promise<T>,firstPage:boolean){
  try{return await read(AbortSignal.timeout(homepageLookupTimeoutMs));}
  catch(error){
    if(!firstPage||!isTransientHomepageLookupError(error))throw error;
    // A fresh signal for one retry only; never use stale or unpublished rows.
    return read(AbortSignal.timeout(homepageLookupTimeoutMs));
  }
}
