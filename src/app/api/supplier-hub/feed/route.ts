import {z} from 'zod';
import {admin,RequestError} from '@/lib/server';
import {supplierVariants} from '@/lib/supplier-catalog';
import {hashSupplierFeedToken,readSupplierBody,saveSupplierCatalog} from '@/lib/supplier-catalog-server';

const headers={'Cache-Control':'no-store'};
export async function POST(request:Request){
  try{
    const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('authorization')??'')?.[1];
    if(!token)return Response.json({error:'Invalid supplier feed token.'},{status:401,headers});
    const {data,error}=await admin().from('supplier_catalog_connections').select('id')
      .eq('provider','webhook').eq('feed_token_hash',hashSupplierFeedToken(token)).maybeSingle();
    if(error)throw error;
    if(!data)return Response.json({error:'Invalid supplier feed token.'},{status:401,headers});
    const parsed=z.object({items:supplierVariants}).strict().safeParse(await readSupplierBody(request));
    if(!parsed.success)return Response.json({error:'Invalid supplier catalog. Check fields, units, and variant IDs.'},{status:400,headers});
    return Response.json({imported:await saveSupplierCatalog(data.id,parsed.data.items)},{headers});
  }catch(error){
    if(error instanceof RequestError)return Response.json({error:error.message},{status:error.status,headers});
    console.error('Supplier catalog ingestion failed',error instanceof Error?error.name:'database');
    return Response.json({error:'Supplier catalog unavailable.'},{status:500,headers});
  }
}
