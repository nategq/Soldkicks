const fields=['order_id','supplier','supplier_sku','quantity','recipient','address_1','address_2',
  'city','state','postal_code','country','tracking_callback_url','tracking_bearer_token'] as const;

export type SupplierExport={id:string;supplier_name:string;supplier_sku:string;shipping_name:string|null;shipping:unknown};

function csvCell(value:unknown){
  const prepared=value==null?'':String(value).replace(/[\u0000-\u001f\u007f]/g,' ');
  const literal=/^\s*[=+@-]/.test(prepared)?"'"+prepared:prepared;
  return '"'+literal.replaceAll('"','""')+'"';
}

export function supplierOrderCsv(order:SupplierExport,callback?:{url:string;token:string}){
  const shipping=order.shipping as {address?:Record<string,unknown>}|null;
  const address=shipping?.address;
  const values=[order.id,order.supplier_name,order.supplier_sku,1,order.shipping_name,
    address?.line1,address?.line2,address?.city,address?.state,address?.postal_code,address?.country,callback?.url,callback?.token];
  return fields.join(',')+'\r\n'+values.map(csvCell).join(',')+'\r\n';
}
