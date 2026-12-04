import {z} from 'zod';
import {sizeRanges,type SizeSystem} from './market';

export const maxListingVariants=16;
export const listingVariantInput=z.object({
  us_size:z.number().finite().multipleOf(.5),
  price_cents:z.number().int().min(500).max(1000000),
  available_units:z.number().int().min(0).max(10000),
}).strict();
export const listingVariantsInput=z.array(listingVariantInput).min(1).max(maxListingVariants);
export type ListingVariantInput=z.infer<typeof listingVariantInput>;

export function validateListingVariants(rows:unknown,sizeSystem:SizeSystem,{mustHaveStock=false}:{mustHaveStock?:boolean}={}){
  const result=listingVariantsInput.safeParse(rows);
  if(!result.success)throw new Error('Enter valid half sizes, prices from $5 to $10,000, and whole quantities from 0 to 10,000.');
  const parsed=result.data;
  const {min,max}=sizeRanges[sizeSystem];
  if(parsed.some(row=>row.us_size<min||row.us_size>max)){
    throw new Error(`Choose ${sizeSystem} sizes from ${min} to ${max}.`);
  }
  if(new Set(parsed.map(row=>row.us_size)).size!==parsed.length)throw new Error('Use each size only once.');
  if(mustHaveStock&&!parsed.some(row=>row.available_units>0))throw new Error('Add stock in at least one size before publishing.');
  return parsed;
}

const sizeText=z.string().regex(/^\d{1,2}(?:\.[05])?$/);
const priceText=z.string().regex(/^\d{1,5}(?:\.\d{1,2})?$/);
const stockText=z.string().regex(/^\d{1,5}$/);
function formNumber(schema:z.ZodString,value:unknown){
  const result=schema.safeParse(value);
  if(!result.success)throw new Error('Check each extra size, price and quantity.');
  return Number(result.data);
}

export function readAdditionalListingVariants(form:FormData){
  const sizes=form.getAll('variant_size');
  const prices=form.getAll('variant_price');
  const quantities=form.getAll('variant_units');
  if(sizes.length!==prices.length||sizes.length!==quantities.length||sizes.length>=maxListingVariants){
    throw new Error('Invalid size rows.');
  }
  return sizes.map((size,index)=>({
    us_size:formNumber(sizeText,size),
    price_cents:Math.round(formNumber(priceText,prices[index])*100),
    available_units:formNumber(stockText,quantities[index]),
  }));
}
