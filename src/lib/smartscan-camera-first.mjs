// Camera-first SmartScan helpers. Pure logic; identification only,
// never authenticity. Category is never guessed from a model name.
export const FOOTWEAR_CATEGORIES = ['sneakers','running','basketball','boots','dress','sandals','loafers','other'];
export function normalizeFootwearCategory(value){
  const v = typeof value==='string' ? value.trim().toLowerCase() : '';
  return FOOTWEAR_CATEGORIES.includes(v) ? v : null;
}
export function categoryLabel(value){
  const c = normalizeFootwearCategory(value);
  return c ? c[0].toUpperCase()+c.slice(1) : 'Unverified';
}
export function releaseDateLabel(value, source){
  if (typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'Unverified';
  return source ? `${value} (${source})` : value;
}
/** @param {{method?:string,confidence?:string|null,alternatives?:number}} [opts] */
export function confidenceReason({method, confidence, alternatives}={}){
  if (method==='barcode') return 'Matched by barcode';
  if (method==='label'||method==='style_code') return 'Matched by box label';
  if (method==='similar') return 'Similar styles — pick yours';
  if (method==='search') return 'Catalog search result — confirm the details';
  if (alternatives>0 && confidence!=='exact') return 'Similar styles — pick yours';
  if (method==='visual') return 'Visual match — confirm the details';
  return 'Confirm the details';
}
// Multi-angle guided capture: side -> heel -> sole -> box label (optional).
export const SCAN_ANGLES = ['side profile','heel','sole','box label if available'];
/** @param {{confidence?:string|null,anglesTried?:string[],declined?:boolean}} [opts] */
export function nextScanAngle({confidence, anglesTried=[], declined=false}={}){
  if (declined || confidence==='exact') return null;
  const next = SCAN_ANGLES.find(a=>!anglesTried.includes(a));
  return next ? {angle:next, prompt:`One more angle can narrow this down — try the ${next}. The box is never required.`} : null;
}
// Combine per-angle visual scores: best score per identity wins.
export function combineAngleScores(angleResults){
  const best = new Map();
  for (const results of angleResults ?? [])
    for (const r of results ?? [])
      if (r?.id && Number.isFinite(r.score) && r.score > (best.get(r.id)?.score ?? -Infinity)) best.set(r.id, r);
  return [...best.values()].sort((a,b)=>b.score-a.score);
}
// Seed-queue readiness from existing verified records (read-only planning).
// Eligible only: approved/locked identity, exact style code, admin-attested
// photo with catalog_display + derived_embedding rights. External photos,
// ambiguous, or already-indexed records are held, never overwritten.
export function seedQueueReadiness(records){
  const ready=[], held=[];
  for (const r of records ?? []){
    const reasons=[];
    if (!r?.styleCode) reasons.push('missing exact style code');
    if (!r?.verified) reasons.push('identity not verified');
    if (!r?.attestedPhoto) reasons.push('no admin-attested photo');
    if (!(r?.rights??[]).includes('catalog_display')) reasons.push('catalog_display rights unconfirmed');
    if (!(r?.rights??[]).includes('derived_embedding')) reasons.push('derived_embedding rights unconfirmed');
    if (r?.ambiguous) reasons.push('ambiguous match held');
    if (r?.alreadyIndexed) reasons.push('already indexed; never overwritten');
    (reasons.length?held:ready).push(reasons.length?{id:r?.id??null,reasons}:{id:r.id,styleCode:r.styleCode});
  }
  return {ready, held, readyCount:ready.length, heldCount:held.length};
}
