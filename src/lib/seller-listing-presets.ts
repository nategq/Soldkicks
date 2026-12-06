export const dispatchPresets=[
  {id:'standard', label:'1–2 business days'},
  {id:'fast', label:'Same or next business day'},
  {id:'extended', label:'3–5 business days'},
] as const;
export const deliveryPresets=[
  {id:'tracking', label:'Check tracking after dispatch'},
  {id:'tracked-1-3', label:'1–3 business days after dispatch'},
  {id:'tracked-3-5', label:'3–5 business days after dispatch'},
] as const;
export type ShippingPresets={
  dispatch:typeof dispatchPresets[number]['id'];
  delivery:typeof deliveryPresets[number]['id'];
};
export const defaultShippingPresets:ShippingPresets={dispatch:'standard',delivery:'tracking'};
const prefix='SoldKicks seller dispatch preset: ';
const prepare=(value:unknown)=>typeof value==='string'?value:'';

export function parseShippingPreset(dispatch:unknown,delivery:unknown):ShippingPresets|null{
  const matchedDispatch=dispatchPresets.find(item=>item.id===prepare(dispatch));
  const matchedDelivery=deliveryPresets.find(item=>item.id===prepare(delivery));
  return matchedDispatch&&matchedDelivery?{dispatch:matchedDispatch.id,delivery:matchedDelivery.id}:null;
}

export function escapeShippingMarker(line:string){
  return line.trim().startsWith(prefix)?'• '+line:line;
}
export function attachListingShipping(description:string,shipping:ShippingPresets){
  const marker=prefix+shipping.dispatch+'/'+shipping.delivery;
  return (description.trim()?description.trim().slice(0,2000-marker.length-2).trim()+'\n\n':'')+marker;
}
export function readListingShipping(description:string|null|undefined){
  const raw=description??'';
  const lines=raw.trimEnd().split(/\r?\n/);
  const end=lines[lines.length-1]??'';
  if(!end.startsWith(prefix))return {description:raw,shipping:null};
  const parts=end.slice(prefix.length).split('/');
  const shipping=parts.length===2?parseShippingPreset(parts[0],parts[1]):null;
  return shipping===null?{description:raw,shipping:null}:{description:lines.slice(0,-1).join('\n').trimEnd(),shipping};
}
export function shippingText(shipping:ShippingPresets){
  return {
    dispatch:dispatchPresets.find(item=>item.id===shipping.dispatch)?.label,
    delivery:shipping.delivery==='tracking'?null:deliveryPresets.find(item=>item.id===shipping.delivery)?.label,
  };
}
export function draftPairDescription(values:{brand:string;model:string;colorway:string;sku:string}){
  const label=[values.brand,values.model].map(s=>s.trim()).filter(Boolean).join(' ');
  if(!values.model.trim())return '';
  return (label+(values.colorway.trim()?' in '+values.colorway.trim():'')+
    (values.sku.trim()?' (style '+values.sku.trim()+')':'')+'. Review the listing photos for the actual pair.').slice(0,1000);
}
