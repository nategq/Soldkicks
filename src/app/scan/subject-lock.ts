import type {ScanFingerprint} from './live-scan-gate';

export const subjectCheckCadenceMs=700;
const matchWindow=2200;

const distance=(a:ScanFingerprint,b:ScanFingerprint)=>a.length&&a.length===b.length
  ?a.reduce((total,n,i)=>total+Math.abs(n-b[i]),0)/a.length:Infinity;

// Two nearby confident detections, not just a sharp camera frame, unlock a
// hands-free capture. A negative or expired observation resets the lock.
export function createSubjectLock(){
  let prior:{signature:ScanFingerprint,time:number}|undefined;
  const clear=()=>{prior=undefined;};
  return {clear,observe(signature:ScanFingerprint,shoe:boolean,time:number,manual=false){
    if(!shoe||!signature.length){clear();return false;}
    const ready=manual||Boolean(prior&&time-prior.time<=matchWindow&&distance(signature,prior.signature)<14);
    prior={signature,time};
    return ready;
  }};
}
