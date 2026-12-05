// Preview-only connectivity check. Never creates Stripe objects, sends mail,
// or writes to Supabase. Detailed provider errors and keys are never logged.
const env=process.env;
const previewBranches=new Set(['soldkicks-official-auctions-sandbox-foundation','soldkicks-category-preview']);
const productionRef='aloahvgxogdhyflipppr';
if(env.VERCEL_ENV==='preview'&&previewBranches.has(env.VERCEL_GIT_COMMIT_REF)&&env.OFFICIAL_AUCTION_SANDBOX==='enabled'){
  const ref=env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF;
  const url=env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'');
  const publishable=env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const service=env.SUPABASE_SERVICE_ROLE_KEY;
  const stripeKey=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY;
  const stripeAccount=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM;
  if(env.STRIPE_MODE!=='test'||!ref||ref===productionRef||!/^[a-z0-9]{20}$/.test(ref)||
    url!==('https://'+ref+'.supabase.co')||!publishable?.startsWith('sb_publishable_')||!service?.startsWith('sb_secret_')||
    !/^[sr]k_test_[A-Za-z0-9]{8,}$/.test(stripeKey??'')||!/^acct_[A-Za-z0-9]+$/.test(stripeAccount??'')){
    console.error('Sandbox connection check blocked: test-only scope or credentials are incomplete.');
    process.exitCode=1;
  }else{
    const read=async (endpoint,headers)=>{
      const r=await fetch(endpoint,{method:'GET',headers,redirect:'error',signal:AbortSignal.timeout(12_000)});
      if(!r.ok)throw new Error('HTTP '+r.status);
      return r.json();
    };
    const checks=await Promise.allSettled([
      (async()=>{
        const [open,guarded]=await Promise.all([
          read(url+'/rest/v1/rpc/official_storefront_grouped_listing_ids?p_excluded=00000000-0000-0000-0000-000000000000&p_limit=1&p_offset=0',{apikey:publishable}),
          read(url+'/rest/v1/rpc/get_listing_variant_options?p_listing=00000000-0000-0000-0000-000000000000',{apikey:service}),
        ]);
        if(!Array.isArray(open)||!Array.isArray(guarded)||guarded.length!==0)throw new Error('unexpected schema response');
      })(),
      (async()=>{
        const auth={Authorization:'Bearer '+stripeKey};
        const [identity,balance]=await Promise.all([
          read('https://api.stripe.com/v1/account',auth),
          read('https://api.stripe.com/v1/balance',auth),
        ]);
        if(identity.id!==stripeAccount||balance.livemode!==false)throw new Error('test account or mode does not match');
      })(),
    ]);
    let failed=false;
    for(const [i,result] of checks.entries()){
      const serviceLabel=i===0?'Supabase Sandbox':'Stripe Sandbox';
      if(result.status==='fulfilled')console.log('PASS '+serviceLabel+' connection (read-only).');
      else{
        const status=/^HTTP [0-9]{3}$/.test(result.reason?.message??'')?' ('+result.reason.message+')':'';
        console.error('FAIL '+serviceLabel+' connection'+status+'.');
        failed=true;
      }
    }
    if(failed)process.exitCode=1;
  }
}
