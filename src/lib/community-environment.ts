import {pinnedSoldKicksProductionAdmin} from './soldkicks-admin-access.mjs';
const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
export function communityPreviewEnabled(env:Readonly<Record<string,string|undefined>>=process.env){
  return env.VERCEL_ENV==='preview'
    && ['soldkicks-community-preview','soldkicks-community-photos-preview'].includes(env.VERCEL_GIT_COMMIT_REF??'')
    && env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')===sandbox
    && Boolean(env.NEXT_PUBLIC_SUPABASE_ANON_KEY)
    && env.SOLDKICKS_COMMUNITY_PREVIEW==='enabled';
}

const production='https://aloahvgxogdhyflipppr.supabase.co';
const communityHost='https://soldkicks.com';

export function communityProductionEnabled(env:Readonly<Record<string,string|undefined>>=process.env){
  const serviceKey=env.SUPABASE_SERVICE_ROLE_KEY;
  const trustedServiceKey=Boolean(serviceKey&&(serviceKey.startsWith('sb_secret_')||/^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(serviceKey)));
  return env.VERCEL_ENV==='production'
    && env.VERCEL_GIT_COMMIT_REF==='main'
    && env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')===production
    && env.NEXT_PUBLIC_APP_URL?.replace(/\/$/,'')===communityHost
    && env.SOLDKICKS_COMMUNITY_PRODUCTION==='enabled'
    && Boolean(env.NEXT_PUBLIC_SUPABASE_ANON_KEY&&(pinnedSoldKicksProductionAdmin(env)||env.ADMIN_EMAIL?.trim()))
    && trustedServiceKey;
}

export function communityEnabled(env:Readonly<Record<string,string|undefined>>=process.env){
  return communityPreviewEnabled(env)||communityProductionEnabled(env);
}
