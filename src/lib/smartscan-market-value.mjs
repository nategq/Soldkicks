// Market value display rules: own completed sales only to start.
// Never relabel retail, never AI-estimate. Suppress stale/absent.
export function marketValueDisplay(sales, now = Date.now()) {
  const valid = (sales ?? []).filter(s =>
    s && s.source === 'soldkicks_completed_sale' &&
    Number.isFinite(s.amountCents) && s.amountCents > 0 &&
    Number.isFinite(Date.parse(s.soldAt)));
  if (!valid.length) return {available:false, label:'Market value unavailable'};
  const latest = Math.max(...valid.map(s=>Date.parse(s.soldAt)));
  if (now - latest > 90*24*3600*1000) return {available:false, label:'Market value unavailable'};
  const amounts = valid.map(s=>s.amountCents).sort((a,b)=>a-b);
  const median = amounts[Math.floor((amounts.length-1)/2)];
  const asOf = new Date(latest).toISOString().slice(0,10);
  return {
    available:true, medianCents:median, lowCents:amounts[0], highCents:amounts[amounts.length-1],
    sampleSize:amounts.length, singleSale:amounts.length===1, asOf,
    source:'SoldKicks completed sales',
    label:`Estimated market value — SoldKicks completed sales, ${asOf}${amounts.length===1?' (single sale)':` (${amounts.length} sales)`}. Not original retail. Identification only; not an authenticity or condition appraisal.`,
  };
}
