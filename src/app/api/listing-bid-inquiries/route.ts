import {z} from 'zod';
import {db,endpoint,RequestError} from '@/lib/server';

const query=z.object({
  listingId:z.uuid(),threadId:z.uuid().optional(),offset:z.coerce.number().int().min(0).max(10000).optional(),
});
const message=z.object({
  listingId:z.uuid(),threadId:z.uuid().optional(),body:z.string().trim().min(1).max(500),
}).strict();
const statuses:Record<string,number>={PT400:400,PT401:401,PT403:403,PT404:404,PT409:409,PT429:429};

function readResult(result:{data:unknown;error:{code:string;message:string}|null}){
  if(result.error){
    if(Object.hasOwn(statuses,result.error.code)) throw new RequestError(result.error.message,statuses[result.error.code]);
    throw result.error;
  }
  return result.data;
}

const read=endpoint(async request=>{
  const params=new URL(request.url).searchParams;
  const {listingId,threadId,offset}=query.parse({
    listingId:params.get('listingId'),threadId:params.get('threadId')??undefined,offset:params.get('offset')??undefined,
  });
  const client=await db();
  return readResult(threadId
    ?await client.rpc('read_storefront_bid_inquiry',{p_listing:listingId,p_thread:threadId,p_skip:offset??0})
    :await client.rpc('list_storefront_bid_inquiries',{p_listing:listingId,p_skip:offset??0}));
});

export async function GET(request:Request){
  const response=await read(request);
  response.headers.set('Cache-Control','private, no-store');
  return response;
}

export const POST=endpoint(async request=>{
  const {listingId,threadId,body}=message.parse(await request.json());
  return readResult(await (await db()).rpc('send_storefront_bid_inquiry',{
    p_listing:listingId,p_thread:threadId??null,p_body:body,
  }));
});
