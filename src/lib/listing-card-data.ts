import type {SupabaseClient} from '@supabase/supabase-js';

export type CardDetails={style_code_sku?:string|null;main_color?:string|null};

// Enrich only the visible, RLS-approved IDs from existing browse functions.
// Older projects or denied enrichments keep the already approved card and size.
export async function withCardDetails<T extends {id:string}>(client:SupabaseClient,items:T[],signal?:AbortSignal):Promise<(T&CardDetails)[]>{
  if(!items.length)return items;
  const data=new Map<string,CardDetails>();
  for(let offset=0;offset<items.length;offset+=100){
    const part=items.slice(offset,offset+100);
    const query=client.from('sneaker_listings').select('id,style_code_sku,main_color').in('id',part.map(item=>item.id));
    const result=await (signal?query.abortSignal(signal):query).overrideTypes<({id:string}&CardDetails)[],{merge:false}>();
    if(result.error)continue;
    for(const {id,style_code_sku,main_color} of result.data??[])data.set(id,{style_code_sku,main_color});
  }
  return items.map(item=>({...item,...data.get(item.id)}));
}

export function cardDetailText(item:CardDetails){
  return [item.style_code_sku,item.main_color].filter(Boolean).join(' · ');
}
