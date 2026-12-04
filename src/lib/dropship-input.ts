import {z} from 'zod';

const clean=(max:number)=>z.string().trim().min(1).max(max).refine(value=>!Array.from(value).some(character=>character.charCodeAt(0)<32||character.charCodeAt(0)===127));
export const dropshipInput=z.object({
  supplier_name:clean(160),
  supplier_url:z.string().trim().max(500).optional().transform(value=>value||null).refine(value=>{
    if(!value)return true;
    try{const url=new URL(value);return url.protocol==='https:'&&Boolean(url.hostname)&&!url.username&&!url.password&&!/\s/.test(value);}
    catch{return false;}
  }),
  supplier_sku:clean(100),
  supplier_cost_cents:z.number().int().min(0).max(1000000),
  shipping_min_days:z.number().int().min(1).max(30),
  shipping_max_days:z.number().int().min(1).max(30),
}).strict().refine(value=>value.shipping_max_days>=value.shipping_min_days);

export const supplierOrderId=clean(100);
