import {quoteSellerFees,SOLDKICKS_MARKETPLACE_FEE_BPS} from './seller-fees';

/** Seller-form preview only; never establishes the amount charged or paid out. */
export function previewSellerPayout(price: string) {
  const input=price.trim();
  if(!input||!/^(?:\d{1,6}(?:\.\d{0,2})?|\.\d{1,2})$/.test(input))return null;
  const [dollars,fraction='']=input.split('.');
  const grossCents=Number(dollars)*100+Number(fraction.padEnd(2,'0'));
  if(grossCents<=0)return null;

  const {platformFeeCents}=quoteSellerFees(grossCents);
  return {
    grossCents,
    platformFeeCents,
    feePercent:SOLDKICKS_MARKETPLACE_FEE_BPS/100,
    payoutBeforeProcessingCents:grossCents-platformFeeCents,
  };
}
