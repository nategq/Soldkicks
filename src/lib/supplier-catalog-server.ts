import 'server-only';
import {createHash} from 'node:crypto';
import {buyerDashboardPreview} from './buyer-dashboard-rollout';
import {sellerDashboardAccess} from './seller-dashboard-access';
import {admin,db,RequestError,viewer} from './server';
import type {SupplierProvider,SupplierScope,SupplierVariant} from './supplier-catalog';

export type CatalogConnection={id:string;name:string;provider:SupplierProvider;scope:SupplierScope;shared:boolean;approved:boolean;official_supplier_id:string|null;owned:boolean};
export type CatalogItem=SupplierVariant&{id:string;connection_id:string;listing_id:string|null};
export type SupplierHubData={connections:CatalogConnection[];items:CatalogItem[];officialSuppliers:{id:string;name:string}[];canImport:boolean};
export const hashSupplierFeedToken=(token:string)=>createHash('sha256').update(token).digest('hex');

export async function supplierHubViewer(scope:SupplierScope){
  const user=await viewer();
  if(!user)throw new RequestError('Sign in to open the Supplier Hub.',401);
  const adminEmail=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if(scope==='official'&&(!adminEmail||!user.email_confirmed_at||user.email?.toLowerCase()!==adminEmail))
    throw new RequestError('Official Drops requires administrator access.',403);
  if(scope==='seller'&&buyerDashboardPreview()&&await sellerDashboardAccess(await db(),user.id,false)!=='verified')
    throw new RequestError('Complete seller verification to open the Supplier Hub.',403);
  return user;
}

type ConnectionRow=Omit<CatalogConnection,'approved'|'owned'>&{owner_id:string};
export async function supplierHubData(scope:SupplierScope):Promise<SupplierHubData>{
  const user=await supplierHubViewer(scope);
  const client=admin();
  const columns='id,owner_id,name,provider,scope,shared,official_supplier_id';
  const [personal,shared,suppliers,imports,profile]=await Promise.all([
    client.from('supplier_catalog_connections').select(columns).eq('owner_id',user.id).eq('scope',scope).order('created_at',{ascending:false}).limit(40),
    client.from('supplier_catalog_connections').select(columns).eq('scope','official').eq('shared',true).order('created_at',{ascending:false}).limit(40),
    client.from('official_suppliers').select('id,name').eq('active',true).eq('approved',true).order('name').limit(100),
    client.from('supplier_catalog_imports').select('item_id,listing_id').eq('owner_id',user.id).eq('scope',scope).order('created_at',{ascending:false}).limit(1000),
    client.from('marketplace_profiles').select('seller_verified').eq('id',user.id).maybeSingle(),
  ]);
  const failure=personal.error||shared.error||suppliers.error||imports.error||profile.error;
  if(failure)throw failure;
  const approved=new Set(suppliers.data!.map(value=>value.id));
  const validShared=(c:ConnectionRow)=>c.shared&&Boolean(c.official_supplier_id&&approved.has(c.official_supplier_id));
  const byId=new Map<string,CatalogConnection>();
  for(const row of [...personal.data!,...shared.data!] as ConnectionRow[]){
    const owned=row.owner_id===user.id&&row.scope===scope;
    if(!owned&&!validShared(row))continue;
    const {id,name,provider,scope:connectionScope,official_supplier_id}=row;
    byId.set(id,{id,name,provider,scope:connectionScope,official_supplier_id,owned,shared:validShared(row),approved:validShared(row)});
  }
  const connections=[...byId.values()];
  if(!connections.length)return {connections,items:[],officialSuppliers:scope==='official'?suppliers.data!:[],canImport:scope==='official'||Boolean(profile.data?.seller_verified)};
  const rows=await client.from('supplier_catalog_items')
    .select('id,connection_id,source_id,title,brand,category,sku,size,photos,cost_cents,retail_cents,shipping_cents,shipping_min_days,shipping_max_days,stock')
    .in('connection_id',[...byId.keys()]).order('updated_at',{ascending:false}).order('id').limit(300);
  if(rows.error)throw rows.error;
  const linked=new Map(imports.data!.map(row=>[row.item_id,row.listing_id]));
  return {connections,items:(rows.data as Omit<CatalogItem,'listing_id'>[]).map(row=>({...row,listing_id:linked.get(row.id)??null})),
    officialSuppliers:scope==='official'?suppliers.data!:[],canImport:scope==='official'||Boolean(profile.data?.seller_verified)};
}

export async function readSupplierBody(request:Request,limit=250000){
  if(Number(request.headers.get('content-length'))>limit||!request.body)throw new RequestError('Supplier input is too large or empty.',413);
  const reader=request.body.getReader();
  const decoder=new TextDecoder();
  let bytes=0,body='';
  try{
    for(;;){const chunk=await reader.read();if(chunk.done)break;bytes+=chunk.value.length;
      if(bytes>limit){await reader.cancel();throw new RequestError('Supplier input is too large.',413);}
      body+=decoder.decode(chunk.value,{stream:true});}
    try{return JSON.parse(body+decoder.decode()) as unknown;}
    catch{throw new RequestError('Use a valid JSON request.',400);}
  }finally{reader.releaseLock();}
}

export async function saveSupplierCatalog(connectionId:string,items:SupplierVariant[]){
  const {data,error}=await admin().rpc('soldkicks_save_supplier_catalog',{p_connection:connectionId,p_items:items});
  if(error?.code==='P0001')throw new RequestError(error.message,409);
  if(error)throw error;
  return data as number;
}
