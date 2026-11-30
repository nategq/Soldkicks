import {endpoint,video,viewer} from '@/lib/server';

export const POST=endpoint(async()=>{
  const user=await viewer();
  const client=video();
  if (user) await client.upsertUsers([{id:user.id}]);
  return {
    apiKey:process.env.STREAM_API_KEY,
    user:user?{id:user.id}:{type:'anonymous'},
    token:client.generateUserToken({user_id:user?.id || '!anon',validity_in_seconds:3600}),
  };
},true);
