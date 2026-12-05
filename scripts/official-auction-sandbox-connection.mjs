// Preview-only connectivity check. Never creates Stripe objects, sends mail,
// or writes to Supabase. Detailed provider errors and keys are never logged.
const env=process.env;
const branch='soldkicks-official-auctions-sandbox-foundation';
const productionRef='aloahvgxogdhyflipppr';
if(env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF===branch&&env.OFFICIAL_AUCTION_SANDBOX==='enabled'){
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

// Manual, expiring one-shot on the dedicated Sandbox branch only.
if (!process.exitCode) {
  // Temporary, explicit Preview-only diagnostic. Never use for live accounts.
  const env = process.env;
  const branch = 'soldkicks-official-auctions-sandbox-foundation';
  const run = 'express-20261205-1';
  const platformId = 'acct_1UhOA1LgC2aFSiLC';
  const database = 'uorfkmptxsgwdkezacyc';
  const deadline = Date.parse('2026-12-05T01:20:00Z');

  const redact = value => String(value ?? '')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[url]')
    .replace(/\b[\w.+%-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[email]')
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, '[authorization]')
    .replace(/\b(?:sk|rk|pk|whsec|acct|cus|pi|pm|seti|tok|btoken|ba|card|link|cs|req|prod|dp|in|tr|txn|po|price|evt|secret|client_secret)_[a-z0-9_-]{6,}\b/gi, '[identifier]')
    .replace(/\b\d{9,}\b/g, '[number]')
    .replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ')
    .slice(0, 800);
  const tag = value => /^[A-Za-z_][A-Za-z0-9_.\[\]-]{0,140}$/.test(value ?? '') ? redact(value) : null;

  if (env.SOLDKICKS_EXPRESS_DIAGNOSTIC === run && Date.now() < deadline) {
    const key = env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY;
    if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== branch ||
        env.STRIPE_MODE !== 'test' || env.OFFICIAL_AUCTION_SANDBOX !== 'enabled' ||
        env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF !== database ||
        env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== 'https://' + database + '.supabase.co' ||
        env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM !== platformId ||
        !/^[rs]k_test_[A-Za-z0-9]{8,}$/.test(key ?? '')) {
      throw new Error('Sandbox Express diagnostic refused: Preview boundary validation failed.');
    }

    const { default: Stripe } = await import('stripe');
    const stripe = new Stripe(key, { timeout: 15_000, maxNetworkRetries: 0 });
    const provider = await Promise.allSettled([stripe.accounts.retrieve(null), stripe.balance.retrieve()]);
    if (provider[0].status !== 'fulfilled' || provider[1].status !== 'fulfilled' ||
        provider[0].value.id !== platformId || provider[1].value.livemode !== false) {
      throw new Error('Sandbox Express diagnostic refused: Stripe account or test mode could not be verified.');
    }

    let account;
    try {
      account = await stripe.accounts.create({
        country: 'US',
        controller: {
          stripe_dashboard: { type: 'express' },
          fees: { payer: 'application' },
          losses: { payments: 'application' },
          requirement_collection: 'stripe',
        },
        capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
        metadata: { soldkicks_sandbox_qa: run },
      }, { idempotencyKey: 'soldkicks_' + run + '_connect_us' });
    } catch (error) {
      const msg = error?.raw?.message ?? error?.message;
      const id = error?.requestId ?? error?.raw?.requestId;
      console.log('SANDBOX_EXPRESS_DIAGNOSTIC', JSON.stringify({
        status: Number(error?.statusCode) || null,
        code: tag(error?.raw?.code ?? error?.code),
        param: tag(error?.raw?.param ?? error?.param),
        requestId: /^req_[A-Za-z0-9]+$/.test(id ?? '') ? id : null,
        message: redact(msg),
      }));
    }
    if (account) {
      if (account.metadata?.soldkicks_sandbox_qa !== run ||
          account.country !== 'US' || !/^acct_[A-Za-z0-9]+$/.test(account.id ?? '') ||
          account.charges_enabled !== false || account.payouts_enabled !== false) {
        throw new Error('Sandbox diagnostic created an unexpected account; no cleanup performed.');
      }
      try {
        const deleted = await stripe.accounts.del(account.id, {
          idempotencyKey: 'soldkicks_' + run + '_cleanup',
        });
        if (deleted.deleted !== true) throw new Error('not deleted');
      } catch {
        throw new Error('Sandbox diagnostic account was created but cleanup needs review.');
      }
      console.log('SANDBOX_EXPRESS_DIAGNOSTIC {"status":200,"result":"Synthetic US Express account created and deleted"}');
    }
  }
}
