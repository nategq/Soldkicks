const sourceHosts=new Map(Object.entries({
  nike:['www.nike.com'],'jordan':['www.nike.com'],adidas:['www.adidas.com'],
  'new balance':['www.newbalance.com'],converse:['www.converse.com'],
  vans:['www.vans.com'],timberland:['www.timberland.com'],asics:['www.asics.com'],
  puma:['us.puma.com','www.puma.com'],reebok:['www.reebok.com','www.reebok.eu'],thorogood:['thorogoodusa.com'],
}));
export const catalogMetadataText=(input,max)=>{
  if(typeof input!=='string'||input.length>max||/[<>\u0000-\u001F]/u.test(input))return '';
  return input.trim();
};
export const normalizeCatalogSku=value=>{
  const sku=catalogMetadataText(value,32).toUpperCase().replace(/^(\d{6})_(\d{2})$/,'$1-$2');
  return /^(?=[A-Z0-9-]*[0-9])[A-Z0-9]{3,19}(?:-[A-Z0-9]{2,8})?$/.test(sku)?sku:'';
};
export function verifiedProductUrl(brand,value,sku,{allowEditorialLaunch=true}={}){
  if(typeof brand!=='string'||typeof value!=='string'||value.length>440||normalizeCatalogSku(sku)!==sku)return '';
  try{
    const link=new URL(value);
    if(link.protocol!=='https:'||link.username||link.password||link.port||!sourceHosts.get(brand.toLowerCase())?.includes(link.hostname))return '';
    const regionalAdidas=link.hostname==='www.adidas.com'&&/^\/[a-z]{2}\/[a-z]{2}\/[a-z0-9.-]+\/[A-Z0-9]+[.]html$/i.test(link.pathname);
    const reebokProduct=brand.toLowerCase()==='reebok'&&/^\/(?:[a-z]{2}-[a-z]{2}\/)?products\/[a-z0-9-]+$/i.test(link.pathname);
    const pumaStyle=brand.toLowerCase()==='puma'&&/^(\d{6})-(\d{2})$/.exec(sku);
    const verifiedSwatch=pumaStyle&&/^\/us\/en\/pd\/[a-z0-9-]+\/\d{6}\/?$/i.test(link.pathname)
      &&link.pathname.replace(/\/$/,'').endsWith('/'+pumaStyle[1])
      &&link.searchParams.getAll('swatch').length===1&&link.searchParams.get('swatch')===pumaStyle[2];
    const thorogoodProduct=brand.toLowerCase()==='thorogood'&&/^\/[a-z0-9-]+-\d{3}-\d{4}\/$/i.test(link.pathname);
    if(!regionalAdidas&&!reebokProduct&&!thorogoodProduct&&!/\/(?:t|pd|p|shop\/p|launch\/t|us|us\/en-us|en-gb\/p|en-us\/p)\/.+/i.test(link.pathname))return '';
    // Exact SKU in a manufacturer's product URL, or an exact SNKRS product announcement
    // already editorially verified in our seed data/approved DropWatch release.
    const exactSku=new RegExp('(?:^|[^A-Z0-9])'+sku+'(?:[^A-Z0-9]|$)');
    const editorialLaunch=allowEditorialLaunch&&link.hostname==='www.nike.com'&&/^\/(?:[a-z]{2}\/)?launch\/t\/[a-z0-9-]+\/?$/i.test(link.pathname);
    if(!exactSku.test(decodeURIComponent(link.pathname).toUpperCase())&&!verifiedSwatch&&!editorialLaunch)return '';
    link.search=verifiedSwatch?'swatch='+pumaStyle[2]:'';
    link.hash='';
    return link.href;
  }catch{return '';}
}
