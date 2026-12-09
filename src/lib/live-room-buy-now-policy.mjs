import {z} from 'zod';

// This release exposes only the Up Next queue. Keep legacy storage private
// and allowlist the queue action and display fields, even with an older RPC.
export const liveRoomQueueWrite=z.object({roomId:z.uuid(),action:z.literal('queue'),ids:z.array(z.uuid()).max(12)}).strict();

const cards=value=>Array.isArray(value)?value.map(({id,brand,model,size,sizeSystem,sizing,condition,retailCents,photo})=>({
  id,brand,model,size,sizeSystem,sizing,condition,retailCents,photo,
})):[];
export function projectLiveRoomMerch(merch,hostView=false){
  return {
    queue:cards(merch.queue),
    queueOptions:hostView&&Array.isArray(merch.queueOptions)?cards(merch.queueOptions):null,
  };
}
