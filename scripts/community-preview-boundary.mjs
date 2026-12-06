// A newly created branch can build before Vercel's branch overrides exist.
// Never emit a Community deployment using the project's inherited database or credentials.
const env=process.env;
if(['soldkicks-community-preview','soldkicks-community-photos-preview','soldkicks-community-directdrop-qa'].includes(env.VERCEL_GIT_COMMIT_REF??'')){
  if(env.VERCEL_ENV!=='preview'||env.NEXT_PUBLIC_SUPABASE_URL!=='https://uorfkmptxsgwdkezacyc.supabase.co'
    ||!env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.startsWith('sb_publishable_')||env.STRIPE_MODE!=='test'
    ||env.SOLDKICKS_COMMUNITY_PREVIEW!=='enabled'
    ||env.SUPABASE_SERVICE_ROLE_KEY!=='disabled-community-preview-no-admin-credential'
    ||env.RESEND_API_KEY!=='disabled-community-preview-no-mail'
    ||(env.VERCEL_GIT_COMMIT_REF==='soldkicks-community-directdrop-qa'
      &&(env.FOOTWEAR_COMMUNITY_ENABLED!=='true'||env.OFFICIAL_CHECKOUT_ENABLED!=='false'
        ||env.OFFICIAL_LIVE_CHECKOUT_ENABLED!=='false'||env.LIVE_AUCTION_AUTOPAY_ENABLED!=='false'))
    ||env.OFFICIAL_CHECKOUT_ENABLED==='true'||env.OFFICIAL_LIVE_CHECKOUT_ENABLED==='true'
    ||env.LIVE_AUCTION_AUTOPAY_ENABLED==='true'){
    throw new Error('SoldKicks Community Preview requires the isolated Sandbox and disabled checkout, admin credential and mail overrides.');
  }
}
