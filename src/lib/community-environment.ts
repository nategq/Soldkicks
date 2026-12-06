const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
export function communityPreviewEnabled(env:Readonly<Record<string,string|undefined>>=process.env){
  return env.VERCEL_ENV==='preview'
    && ['soldkicks-community-preview','soldkicks-community-photos-preview'].includes(env.VERCEL_GIT_COMMIT_REF??'')
    && env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')===sandbox
    && Boolean(env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    && env.SOLDKICKS_COMMUNITY_PREVIEW==='enabled';
}
