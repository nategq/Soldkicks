import {z} from 'zod';
import {sizeSystems} from './market';
import {postedFootwearRange,type ListingFootwearCategory} from './listing-footwear-category';
import {footwearSizingValues} from './footwear-sizing';
import {localizedFootwear} from './localized-footwear';

export const maxListingVariants=16;
export const listingVariantInput=z.object({
  us_size:z.number().finite().multipleOf(.5),
  size_system:z.enum(sizeSystems),
  footwear_sizing:z.enum(footwearSizingValues).nullable(),
  price_cents:z.number().int().min(500).max(1000000),
  available_units:z.number().int().min(0).max(10000),
}).strict();
export const listingVariantsInput=z.array(listingVariantInput).min(1).max(maxListingVariants);
export type ListingVariantInput=z.infer<typeof listingVariantInput>;

export function validateListingVariants(rows:unknown,{mustHaveStock=false,category,brand}:{mustHaveStock?:boolean;category?:ListingFootwearCategory|null;brand?:string}={}){
  const result=listingVariantsInput.safeParse(rows);
  if(!result.success)throw new Error('Enter valid half sizes, prices from $5 to $10,000, and whole quantities from 0 to 10,000.');
  const parsed=result.data;
  for(const row of parsed){
    if(category==='kids'?row.footwear_sizing!==null:row.footwear_sizing===null)throw new Error('Use the correct footwear sizing for each stock row.');
    const {min,max}=postedFootwearRange(row.size_system,category==='kids'?'youth':row.footwear_sizing);
    if(row.us_size<min||row.us_size>max)throw new Error(`Choose ${row.size_system} sizes from ${min} to ${max}.`);
  }
  const stockKeys=parsed.map(row=>{
    // Locale only changes display; two proven equivalent labels must not
    // create two stock rows for the same physical size on a single SKU.
    const exact=category&&brand?localizedFootwear({...row,brand,footwear_category:category},['en-US']).equivalents.US:null;
    return exact??'/'+row.footwear_sizing+':'+row.size_system+':'+row.us_size;
  });
  if(new Set(stockKeys).size!==parsed.length)throw new Error('Use each physical size only once, even if it has multiple regional labels.');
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
