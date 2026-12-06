import 'server-only';

export function footwearCommunityEnabled(env:Record<string,string|undefined>=process.env){
  return env.FOOTWEAR_COMMUNITY_ENABLED==='true'
    && Boolean(env.NEXT_PUBLIC_SUPABASE_URL&&env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}
