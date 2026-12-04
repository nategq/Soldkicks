// Keep size-tag annotations separate from model identity and selling sizes.
export const scanSizeTagPattern=/^(?:(?:US|UK|EU|CM|JP) )?\d{1,3}(?:[.,]\d{1,2}| (?:1\/2|1\/3|2\/3))?(?: ?[CMWY])?$/;
export const normalizeScanSizeTag=(value:string)=>value.trim().toUpperCase().replace(/\s+/g,' ');

// Offer a suggestion only when OCR found one unambiguous, explicit size system.
export function sizeTagFromLabel(label:string){
  const text=label.toUpperCase();
  const tags=[...new Set([...text.matchAll(/\b(US|UK|EU|CM|JP)\s*[:#]?\s*(\d{1,3}(?:[.,]\d{1,2}| (?:1\/2|1\/3|2\/3))?(?:[CMWY])?)(?![A-Z0-9.,/])/g)]
    .map(([,system,size])=>system+' '+size).filter(value=>scanSizeTagPattern.test(value)))];
  return tags.length===1?tags[0]:undefined;
}
