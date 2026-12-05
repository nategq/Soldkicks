import 'server-only';
import {admin,db,RequestError,validRequestOrigin} from './server';
import {communityPreviewEnabled} from './community-environment';
import {listingSize,type Listing} from './market';

type Client=Awaited<ReturnType<typeof db>>;
export function communityError(error:{code?:string;message?:string}|null){
  if(!error)return;
  if(error.code==='P0001'||error.code==='42501'){
    const message=error.message??'';
    if(/rate limit|too (?:many|fast)|slow down|wait/i.test(message))throw new RequestError('Please wait before trying again.',429);
    if(/restrict|mute|ban|suspend|sign|auth/i.test(message))throw new RequestError('This action is not available for this account.',403);
    throw new RequestError('This community action is unavailable.',409);
  }
  if(['23503','23505','23514','22P02'].includes(error.code??''))throw new RequestError('This community action is unavailable.',409);
  // Never expose operational error details, database names, or SQL hints.
  throw new RequestError('Community chat is temporarily unavailable.',503);
}
export function isCommunityAdministrator(user:{email?:string;email_confirmed_at?:string}){
  const expected=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  return Boolean(expected&&user.email_confirmed_at&&user.email?.toLowerCase()===expected);
}
function communityAdminConfigured(){
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if(!key)return false;
  if(/^sb_secret_[A-Za-z0-9_-]{24,}$/.test(key))return true;
  try{
    const parts=key.split('.');
    if(parts.length!==3)return false;
    const payload=JSON.parse(Buffer.from(parts[1],'base64url').toString());
    return payload.role==='service_role'&&payload.ref==='uorfkmptxsgwdkezacyc';
  }catch{return false;}
}
export async function communityHandler(request:Request,run:(client:Client,user:{id:string;email?:string;email_confirmed_at?:string})=>Promise<unknown>,moderating=false){
  const noStore={'Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Vary':'Cookie'};
  try{
    if(!communityPreviewEnabled())throw new RequestError('Not found',404);
    const readWithoutOrigin=request.method==='GET'&&!request.headers.has('origin')
      && ['same-origin',null].includes(request.headers.get('sec-fetch-site'));
    if(!readWithoutOrigin&&!validRequestOrigin(request))throw new RequestError('Invalid request origin',403);
    const client=await db();
    const {data:{user}}=await client.auth.getUser();
    if(!user)throw new RequestError('Log in to join the community.',401);
    if(moderating&&(!isCommunityAdministrator(user)||!communityAdminConfigured()))
      throw new RequestError('Not found',404);
    const result=await run(client,user);
    if(result instanceof Response){
      const headers=new Headers(result.headers);
      for(const [name,value] of Object.entries(noStore))headers.set(name,value);
      return new Response(result.body,{status:result.status,headers});
    }
    return Response.json(result,{headers:noStore});
  }catch(error){
    const status=error instanceof RequestError?error.status:
      (error instanceof SyntaxError||(error instanceof Error&&error.name==='ZodError'))?400:503;
    const message=error instanceof RequestError?error.message:status===400?'Invalid request data.':'Community chat is temporarily unavailable.';
    return Response.json({error:message},{status,headers:noStore});
  }
}
export const communityAdminClient=()=>admin();
export async function communityJson(request:Request,maxBytes=4096){
  const stream=request.body?.getReader();
  if(!stream)throw new RequestError('Invalid request data.',400);
  const decoder=new TextDecoder();
  let collected='',bytes=0;
  try{
    while(true){
      const {value,done}=await stream.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>maxBytes)throw new RequestError('Invalid request data.',413);
      collected+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(collected+decoder.decode());
  }finally{
    // Stop reading untrusted bodies after the fixed size cap.
    await stream.cancel().catch(()=>{});
    stream.releaseLock();
  }
}

type SharedListing=Pick<Listing,'id'|'seller_id'|'is_official'|'brand'|'model_name'|'size_system'|'us_size'|'footwear_sizing'|'apparel_size'|'product_category'|'photo_urls'|'price_cents'|'condition'>;
const columns='id,seller_id,is_official,brand,model_name,size_system,us_size,footwear_sizing,apparel_size,product_category,photo_urls,price_cents,condition';
function safePhoto(url:string|undefined){
  if(!url||!process.env.NEXT_PUBLIC_SUPABASE_URL)return null;
  try{
    const photo=new URL(url);
    if(photo.protocol==='https:'&&photo.origin===new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin
      && !photo.username&&!photo.password&&!photo.search&&!photo.hash
      && /^\/storage\/v1\/object\/public\/sneaker-photos\/[a-z\d_%/.-]+\.(?:jpg|jpeg|png|webp)$/i.test(photo.pathname)
      && !/%2e|%2f|%5c/i.test(photo.pathname))return photo.href;
  }catch{/* Don't render arbitrary image URLs. */}
  return null;
}
function listings(client:Client){
  // Use the ordinary session and existing public RLS. Never expand this select to
  // seller contact information, private costs, payment data, or archived stock.
  return client.from('sneaker_listings').select(columns).eq('status','active').eq('listing_type','buy_now')
    .is('stream_id',null).or('variant_quantity.is.null,variant_quantity.gt.0');
}
function present(l:SharedListing){
  return {id:l.id,photoUrl:safePhoto(l.photo_urls?.[0]),brand:l.brand,model:l.model_name,size:listingSize(l),
    condition:l.condition,priceCents:l.price_cents,listingUrl:'/marketplace?listing='+encodeURIComponent(l.id),
    shopUrl:l.is_official?'/#official-drops':'/sellers/'+encodeURIComponent(l.seller_id),available:false};
}
export async function currentCommunityListings(client:Client,ids:string[]){
  if(!ids.length)return new Map<string,ReturnType<typeof present>>();
  const requested=[...new Set(ids)].slice(0,100);
  const current=await client.rpc('community_available_listing_ids',{p_ids:requested});
  const allowed=new Set(requested);
  const eligible=current.error||!Array.isArray(current.data)?[]:current.data.filter((id):id is string=>typeof id==='string'&&allowed.has(id));
  if(!eligible.length)return new Map<string,ReturnType<typeof present>>();
  const {data,error}=await listings(client).in('id',eligible).overrideTypes<SharedListing[],{merge:false}>();
  // Contacts and costs are never returned; hidden, depleted, or missing cards disappear.
  if(error)return new Map<string,ReturnType<typeof present>>();
  return new Map((data??[]).map(l=>[l.id,present(l)]));
}
export async function communityViewerRole(client:Client,user:{email?:string;email_confirmed_at?:string}){
  if(isCommunityAdministrator(user))return 'admin';
  const {data}=await client.rpc('my_marketplace_profile').maybeSingle<{seller_verified:boolean}>();
  return data?.seller_verified?'seller':'buyer';
}
export async function communityAdminBadge(authorIds:string[]){
  const id=process.env.SOLDKICKS_COMMUNITY_ADMIN_ID;
  // At most one configured account lookup; never enumerate Auth users or expose email.
  if(!id||!authorIds.includes(id)||!communityAdminConfigured())return null;
  const {data,error}=await communityAdminClient().auth.admin.getUserById(id);
  return !error&&data.user&&isCommunityAdministrator(data.user)?id:null;
}
export async function ownCommunityListings(client:Client,user:{id:string;email?:string;email_confirmed_at?:string}){
  const access=await client.rpc('community_can_receive');
  communityError(access.error);
  if(access.data!==true)throw new RequestError('This action is not available for this account.',403);
  const role=await communityViewerRole(client,user);
  if(role==='buyer')return [];
  const {data,error}=await listings(client).eq('is_official',false).eq('seller_id',user.id).order('created_at',{ascending:false}).limit(25)
    .overrideTypes<SharedListing[],{merge:false}>();
  communityError(error);
  const current=await currentCommunityListings(client,(data??[]).map(l=>l.id));
  return (data??[]).flatMap(l=>current.has(l.id)?[{id:l.id,brand:l.brand,model:l.model_name,size:listingSize(l)}]:[]);
}
