'use client';

import {useState} from 'react';
import {dollars} from '@/lib/market';
import {estimateOfficialMarketPrice,type OfficialMarketCosts} from '@/lib/official-market-pricing';

const fields = {
  itemAskCents:'Item ask',
  sourcingFeesCents:'Sourcing fees',
  shippingCents:'All shipping',
  sourcingTaxCents:'Sourcing tax',
} satisfies Record<keyof OfficialMarketCosts,string>;
const keys=Object.keys(fields) as (keyof OfficialMarketCosts)[];

export default function MarketPriceEstimator(){
  const [input,setInput]=useState<Record<keyof OfficialMarketCosts,string>>({
    itemAskCents:'',sourcingFeesCents:'',shippingCents:'',sourcingTaxCents:'',
  });
  const amounts=keys.map(key=>/^\d{1,5}(\.\d{1,2})?$/.test(input[key])?Math.round(Number(input[key])*100):null);
  const estimate=amounts[0]!==null&&amounts[0]>0&&amounts.every(n=>n!==null)?estimateOfficialMarketPrice({
    itemAskCents:amounts[0],sourcingFeesCents:amounts[1]!,shippingCents:amounts[2]!,sourcingTaxCents:amounts[3]!,
  }):null;
  return <details className="panel"><summary>On-demand price estimate</summary>
    <p className="muted my-2 text-sm">Use a fresh quote for one size. Enter 0 only for a confirmed zero cost. This does not reserve stock or change prices.</p>
    <div className="grid gap-3 sm:grid-cols-2">{keys.map(key=><label key={key}>{fields[key]} ($)
      <input inputMode="decimal" value={input[key]} onChange={e=>setInput({...input,[key]:e.target.value.trim()})}/>
    </label>)}</div>
    <p role="status" className="my-2 text-sm">{estimate?
      <>Delivered cost {dollars(estimate.deliveredCostCents)} · Suggested price <strong>{dollars(estimate.priceCents)}</strong> · Estimated contribution {dollars(estimate.estimatedContributionCents)} after standard domestic card processing.</>:
      'Enter the item cost and all other quoted costs to calculate a price.'}</p>
    <p className="muted text-xs">Estimates exclude returns, other fees and changes in supplier cost.</p>
  </details>;
}
