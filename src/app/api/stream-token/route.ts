import {readHostedLivePilotCameraRole} from '@/lib/soldkicks-live-direct-auction-browser-runtime';
import {z} from 'zod';
import {admin,endpoint,RequestError,video,viewer} from '@/lib/server';
import {assertMarketplaceCanBroadcast} from '@/lib/marketplace-moderation';
import {publicBroadcastEntryActive} from '../../../lib/broadcast-host-entry.mjs';

export const POST=endpoint(async request=>{
  const {spectator,roomId}=z.object({spectator:z.boolean().optional(),roomId:z.uuid().optional()}).strict().parse(await request.json());
  const client=video();
  if(spectator!==false||!roomId){
    // Browsing always uses read-only spectator identity, including requests from
    // earlier browse builds that did not request a room-scoped host token.
    if(spectator===false&&!roomId)throw new RequestError('Refresh Seller Studio and reopen your room.',409);
    return {apiKey:process.env.STREAM_API_KEY,user:{type:'anonymous'},
      token:client.generateUserToken({user_id:'!anon',validity_in_seconds:3600})};
  }
  const user=await viewer();
  if(!user)throw new RequestError('Log in to broadcast',401);
  await assertMarketplaceCanBroadcast(user.id);
  // Public gate open (or emergency stop): eligibility + own-room ownership
  // decide the camera token; pilot pinning no longer does. Gate closed:
  // the pilot camera role below is unchanged.
  const publicHost=publicBroadcastEntryActive(process.env)
    ?await (await import('../../../lib/broadcast-host-server')).assertPublicBroadcastHost(user)
    :false;
  const pilot=publicHost?'legacy':await readHostedLivePilotCameraRole(roomId,user);
  if(pilot==='denied')throw new RequestError('This Live Room cannot broadcast.',403);
  if(pilot==='legacy'){
    const {data,error}=await admin().from('live_streams').select('id')
      .eq('id',roomId).eq('seller_id',user.id).in('status',['preparing','live']).is('moderation_ended_at',null).maybeSingle();
    if(error)throw error;
    if(!data)throw new RequestError('This Live Room cannot broadcast.',403);
  }
  await client.upsertUsers([{id:user.id}]);
  return {apiKey:process.env.STREAM_API_KEY,user:{id:user.id},
    token:client.generateCallToken({user_id:user.id,call_cids:['livestream:'+roomId],validity_in_seconds:900})};
},true);
