import {loadUpcomingShows} from '@/lib/scheduled-live-shows';
import {z} from 'zod';
import {approvedMultiSellerCanHost} from '@/lib/soldkicks-multi-seller-auction-live-browser-runtime';
import {assertMarketplaceCanBroadcast} from '@/lib/marketplace-moderation';
import {account,admin,endpoint,RequestError,viewer} from '@/lib/server';

const action=z.discriminatedUnion('action',[
  z.object({action:z.literal('bookmark'),id:z.uuid(),intent:z.enum(['follow','email','app','remove'])}).strict(),
  z.object({action:z.literal('create'),title:z.string().trim().min(1).max(80),at:z.iso.datetime()}).strict(),
  z.object({action:z.enum(['arm','disarm','cancel']),id:z.uuid()}).strict(),
]);

const readShows=endpoint(async()=>loadUpcomingShows(),true);
export async function GET(request:Request){
  const response=await readShows(request);
  response.headers.set('Cache-Control','private, no-store');
  return response;
}

export const POST=endpoint(async request=>{
  const input=action.parse(await request.json());
  const user=await viewer();
  if(!user?.email_confirmed_at||user.is_anonymous!==false)throw new RequestError('Verify your SoldKicks account to continue.',403);
  const client=admin();
  if(input.action==='bookmark'){
    const res=await client.rpc('soldkicks_set_show_bookmark',{p_actor:user.id,p_show:input.id,p_intent:input.intent});
    if(res.error)throw res.error;
    if(res.data!==true)throw new RequestError('This show is no longer available to bookmark, or your bookmark limit is reached.',409);
    return {ok:true};
  }
  if(input.action==='create'||input.action==='arm'){
    await assertMarketplaceCanBroadcast(user.id);
    const profile=await account();
    if(profile.id!==user.id||(!profile.seller_verified&&!await approvedMultiSellerCanHost(user)))
      throw new RequestError('Complete seller verification before scheduling a show.',403);
  }
  const res=await client.rpc('soldkicks_manage_scheduled_show',{
    p_actor:user.id,p_action:input.action,p_show:input.action==='create'?null:input.id,
    p_title:input.action==='create'?input.title:null,p_at:input.action==='create'?input.at:null,
  });
  if(res.error)throw res.error;
  if(res.data!==true)throw new RequestError(input.action==='arm'
    ?'Select the show within two hours of its start time, before going live.'
    :input.action==='create'?'Choose a start time between 5 minutes and 90 days from now. You can schedule up to 8 shows.'
    :'This scheduled show cannot be changed.',409);
  return {ok:true};
});
