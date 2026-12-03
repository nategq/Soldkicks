const site='https://soldkicks.com';
const title='SoldKicks DropWatch™';
const summary='Upcoming sneakers and release updates from SoldKicks.';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const dateLabel=new Intl.DateTimeFormat('en-US',{timeZone:'UTC',dateStyle:'long'});
const launchLabel=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'});

export const dropWatchFeedPageSize=100;
export type FeedRelease={
  id:string; brand:string; model_name:string; colorway:string|null; style_code_sku:string;
  release_date:string|null; release_at:string|null; status:'confirmed'|'rumored';
  retail_price_cents:number|null; image_path:string|null; featured:boolean; updated_at:string|null;
};

function isoDate(value:string|null){
  if(!value)return null;
  const milliseconds=Date.parse(value);
  return Number.isFinite(milliseconds)?new Date(milliseconds).toISOString():null;
}

function allowedImage(path:string|null,supabaseUrl:string){
  const [owner,name,extra]=path?.split('/')??[];
  if(!owner||!name||extra!==undefined||!uuid.test(owner))return null;
  const [asset,format]=name.split('.');
  if(!uuid.test(asset)||!['jpg','png','webp'].includes(format)||name!==asset+'.'+format)return null;
  try{
    const url=new URL(supabaseUrl);
    if(url.protocol!=='https:'||url.username||url.password)return null;
    return {url:new URL('/storage/v1/object/public/dropwatch-images/'+owner+'/'+name,url.origin).href,
      mimeType:format==='jpg'?'image/jpeg':'image/'+format};
  }catch{return null;}
}

export function formatDropWatchRelease(row:FeedRelease,supabaseUrl:string){
  if(!uuid.test(row.id))return null;
  const url=site+'/releases/'+row.id;
  const releaseAt=row.status==='confirmed'?isoDate(row.release_at):null;
  const calendarDate=/^\d{4}-\d{2}-\d{2}$/.test(row.release_date??'')?row.release_date:null;
  const formattedTime=releaseAt?launchLabel.format(new Date(releaseAt))+' ET':
    calendarDate&&isoDate(calendarDate)?dateLabel.format(new Date(calendarDate)):null;
  const releaseLabel=(row.status==='confirmed'?'Confirmed release':'Unconfirmed release')+
    (formattedTime?': '+formattedTime:' · date to be announced');
  const image=allowedImage(row.image_path,supabaseUrl);
  const retailPriceCents=row.retail_price_cents;
  const productName=row.brand+' '+row.model_name;
  const price=retailPriceCents===null?null:new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(retailPriceCents/100);
  const caption=[productName,row.colorway,releaseLabel,price?price+' US retail':null,'Style code: '+row.style_code_sku,url]
    .filter(Boolean).join('\n');
  return {id:row.id,url,productName,brand:row.brand,sneakerName:row.model_name,colorway:row.colorway,styleCode:row.style_code_sku,
    releaseDate:calendarDate,releaseAt,retailPriceCents,currency:'USD',status:row.status,featured:row.featured,
    imageUrl:image?.url??null,imageType:image?.mimeType??null,updatedAt:isoDate(row.updated_at),caption};
}

type FeedItem=NonNullable<ReturnType<typeof formatDropWatchRelease>>;

export function feedUrl(format:'xml'|'json',page:number){
  return site+'/api/dropwatch/feed.'+format+(page>1?'?page='+page:'');
}

export function jsonFeed(items:FeedItem[],page:number,more:boolean){
  return {
    version:'https://jsonfeed.org/version/1.1',
    title,description:summary,home_page_url:site+'/releases',
    feed_url:feedUrl('json',page),
    ...(more?{next_url:feedUrl('json',page+1)}:{}),
    items:items.map(release=>({
      id:release.url,url:release.url,title:release.productName,content_text:release.caption,
      ...(release.imageUrl?{image:release.imageUrl}:{}),
      ...(release.updatedAt?{date_modified:release.updatedAt}:{}),
      _dropwatch:{brand:release.brand,sneakerName:release.sneakerName,colorway:release.colorway,
        styleCode:release.styleCode,releaseDate:release.releaseDate,releaseAt:release.releaseAt,
        retailPriceCents:release.retailPriceCents,currency:release.currency,status:release.status,
        featured:release.featured,imageUrl:release.imageUrl,releaseUrl:release.url},
    })),
  };
}

export function escapeXml(value:string){
  let safe='';
  for(const char of value){
    const n=char.codePointAt(0)!;
    if(n===9||n===10||n===13||(n>=32&&n<=55295)||(n>=57344&&n<=65533)||(n>=65536&&n<=1114111))safe+=char;
  }
  const entities:Record<string,string>={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'};
  return safe.replace(/[&<>"']/g,char=>entities[char]??char);
}

export function rssFeed(items:FeedItem[],page:number,more:boolean){
  const e=escapeXml;
  const tag=(name:string,value:string|null)=>value===null?'':'<'+name+'>'+e(value)+'</'+name+'>';
  const item=items.map(release=>'<item>'+tag('title',release.productName)+tag('link',release.url)+
    '<guid isPermaLink="true">'+e(release.url)+'</guid>'+
    // RSS descriptions can be rendered as HTML. Escape for both the XML and the consumer’s HTML layer.
    tag('description',e(release.caption))+
    tag('pubDate',release.updatedAt?new Date(release.updatedAt).toUTCString():null)+
    tag('category',release.brand)+tag('dk:brand',release.brand)+tag('dk:sneakerName',release.sneakerName)+
    tag('dk:colorway',release.colorway)+tag('dk:styleCode',release.styleCode)+tag('dk:releaseDate',release.releaseDate)+
    tag('dk:releaseAt',release.releaseAt)+tag('dk:status',release.status)+tag('dk:featured',String(release.featured))+
    tag('dk:retailPriceCents',release.retailPriceCents===null?null:String(release.retailPriceCents))+
    tag('dk:currency',release.currency)+
    (release.imageUrl?'<media:content medium="image" type="'+e(release.imageType??'')+'" url="'+e(release.imageUrl)+'"/>':'')+
    '</item>').join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n'+
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dk="'+site+'/api/dropwatch/feed.xml">'+
    '<channel>'+tag('title',title)+tag('link',site+'/releases')+tag('description',summary)+tag('language','en-US')+
    '<atom:link rel="self" type="application/rss+xml" href="'+e(feedUrl('xml',page))+'"/>'+
    (more?'<atom:link rel="next" type="application/rss+xml" href="'+e(feedUrl('xml',page+1))+'"/>':'')+
    item+'</channel></rss>';
}
