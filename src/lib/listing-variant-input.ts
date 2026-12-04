import {z} from 'zod';
import {sizeRanges,sizeSystems} from './market';
import {footwearSizingValues} from './footwear-sizing';

export const maxListingVariants=16;
export const listingVariantInput=z.object({
  us_size:z.number().finite().multipleOf(.5),
  size_system:z.enum(sizeSystems),
  footwear_sizing:z.enum(footwearSizingValues),
  price_cents:z.number().int().min(500).max(1000000),
  available_units:z.number().int().min(0).max(10000),
}).strict();
export const listingVariantsInput=z.array(listingVariantInput).min(1).max(maxListingVariants);
export type ListingVariantInput=z.infer<typeof listingVariantInput>;

export function validateListingVariants(rows:unknown,{mustHaveStock=false}:{mustHaveStock?:boolean}={}){
  const result=listingVariantsInput.safeParse(rows);
  if(!result.success)throw new Error('Enter valid half sizes, prices from $5 to $10,000, and whole quantities from 0 to 10,000.');
  const parsed=result.data;
  for(const row of parsed){
    const {min,max}=sizeRanges[row.size_system];
    if(row.us_size<min||row.us_size>max)throw new Error(`Choose ${row.size_system} sizes from ${min} to ${max}.`);
  }
  if(new Set(parsed.map(row=>`${row.footwear_sizing}:${row.size_system}:${row.us_size}`)).size!==parsed.length)throw new Error('Use each footwear sizing, size system and number combination only once.');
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

export function readAdditionalListingVariants(form:FormData,primary:{system:unknown;footwear:unknown}){
  const sizes=form.getAll('variant_size');
  const prices=form.getAll('variant_price');
  const quantities=form.getAll('variant_units');
  const systems=form.getAll('variant_size_system');
  const labels=form.getAll('variant_footwear_sizing');
  if(sizes.length!==prices.length||sizes.length!==quantities.length||sizes.length!==systems.length||sizes.length!==labels.length||sizes.length>=maxListingVariants){
    throw new Error('Invalid size rows.');
  }
  return sizes.map((size,index)=>({
    us_size:formNumber(sizeText,size),
    size_system:systems[index]===''?primary.system:systems[index],
    footwear_sizing:labels[index]===''?primary.footwear:labels[index],
    price_cents:Math.round(formNumber(priceText,prices[index])*100),
    available_units:formNumber(stockText,quantities[index]),
  }));
}
