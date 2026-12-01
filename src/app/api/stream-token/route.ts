import {z} from 'zod';
import {endpoint,video,viewer} from '@/lib/server';

export const POST=endpoint(async request=>{
  const {spectator}=z.object({spectator:z.boolean().optional()}).parse(await request.json());
  const user=spectator?null:await viewer();
  const client=video();
  if (user) await client.upsertUsers([{id:user.id}]);
  return {
    apiKey:process.env.STREAM_API_KEY,
    user:user?{id:user.id}:{type:'anonymous'},
    token:client.generateUserToken({user_id:user?.id || '!anon',validity_in_seconds:3600}),
  };
},true);
