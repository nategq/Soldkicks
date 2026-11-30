import {z} from 'zod';
import {account,admin,endpoint,RequestError,video} from '@/lib/server';

const schema=z.discriminatedUnion('action',[
  z.object({action:z.literal('prepare'),title:z.string().trim().min(1).max(100)}),
  z.object({action:z.enum(['start','end']),roomId:z.uuid()}),
  z.object({action:z.literal('pin'),roomId:z.uuid(),listingId:z.uuid(),seconds:z.union([z.literal(15),z.literal(30),z.literal(60)]).optional()}),
]);

export const POST=endpoint(async request=>{
  const seller=await account();
  if (!seller.seller_verified) throw new RequestError('Complete seller verification in your profile',403);
  const payload=schema.parse(await request.json());
  const client=admin();
  if (payload.action==='prepare') {
    let {data:room,error}=await client.from('live_streams').select('*').eq('seller_id',seller.id).neq('status','ended').maybeSingle();
    if (error) throw error;
    if (!room) {
      ({data:room,error}=await client.from('live_streams').insert({seller_id:seller.id,title:payload.title}).select().single());
      if (error) throw error;
    }
    const stream=video();
    await stream.upsertUsers([{id:seller.id,name:seller.username}]);
    await stream.video.call('livestream',room!.id).getOrCreate({data:{created_by_id:seller.id}});
    return room;
  }
  const {data:room,error}=await client.from('live_streams').select('*').eq('id',payload.roomId).eq('seller_id',seller.id).maybeSingle();
  if (error) throw error;
  if (!room || room.status==='ended') throw new RequestError('Room is closed',409);
  if (payload.action==='pin') {
    const {error:pinError}=await client.rpc('pin_listing',{p_room:room.id,p_seller:seller.id,p_listing:payload.listingId,p_seconds:payload.seconds??null});
    if (pinError?.code==='P0001') throw new RequestError(pinError.message,409);
    if (pinError) throw pinError;
  } else {
    const call=video().video.call('livestream',room.id);
    if (payload.action==='start') await call.goLive();
    else await call.end();
    const {error:updateError}=await client.from('live_streams').update({status:payload.action==='start'?'live':'ended'}).eq('id',room.id).neq('status','ended');
    if (updateError) throw updateError;
  }
  return {id:room.id};
});
