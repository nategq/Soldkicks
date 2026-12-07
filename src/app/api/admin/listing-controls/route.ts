import {soldKicksAdminEmail} from '../../../../lib/soldkicks-admin-access.mjs';
import {z} from 'zod';
import {admin,endpoint,RequestError,viewer} from '@/lib/server';

const target={listingId:z.uuid()};
const reason=z.string().trim().min(3).max(240).refine(value=>!/\p{Cc}/u.test(value));
const label=(max:number)=>z.string().trim().min(1).max(max).refine(value=>!/\p{Cc}/u.test(value));
const input=z.discriminatedUnion('action',[
  z.object({action:z.literal('status'),...target}).strict(),
  z.object({action:z.literal('end_bid'),...target,reason}).strict(),
  z.object({action:z.literal('edit'),...target,reason,revision:z.string().regex(/^[a-f0-9]{32}$/),
    description:z.string().trim().max(2000).nullable(),brand:label(64).optional(),modelName:label(100).optional(),
    priceCents:z.number().int().min(500).max(1000000).optional()}).strict(),
]);
const controls=endpoint(async request=>{
  const actor=await viewer();
  const email=soldKicksAdminEmail(actor);
  if(!actor||!email) throw new RequestError('Moderator access required',403);
  const body=input.parse(await request.json());
  const client=admin();
  const target={p_actor:actor.id,p_admin_email:email,p_listing:body.listingId};
  const result=body.action==='status'
    ?await client.rpc('admin_listing_control_state',target)
    :body.action==='end_bid'
      ?await client.rpc('admin_end_listing_bid',{...target,p_reason:body.reason})
      :await client.rpc('admin_edit_listing',{...target,p_reason:body.reason,p_revision:body.revision,p_description:body.description,
        p_brand:body.brand??null,p_model_name:body.modelName??null,p_price_cents:body.priceCents??null});
  if(result.error?.code==='P0001'){
    if(result.error.message==='Listing not found') throw new RequestError('Listing not found',404);
    if(/administrator|moderator|not authorized/i.test(result.error.message)) throw new RequestError('Moderator access required',403);
    throw new RequestError(result.error.message,409);
  }
  if(result.error||!result.data) throw result.error??new Error('Listing action could not be verified');
  return {ok:true,...result.data};
});
export async function POST(request:Request){
  const response=await controls(request);
  response.headers.set('Cache-Control','private, no-store');
  return response;
}
