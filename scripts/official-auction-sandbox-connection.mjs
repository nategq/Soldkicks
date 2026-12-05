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

/* Temporary synthetic account/link probe. No payment, transfer, payout, login or email actions. */
{
  const env = process.env;
  const run = 'express-v2-20261205-a';
  const flag = 'SOLDKICKS_EXPRESS_V2_DIAGNOSTIC';
  const branch = 'soldkicks-official-auctions-sandbox-foundation';
  const sandbox = 'acct_1UhOA1LgC2aFSiLC';
  const db = 'uorfkmptxsgwdkezacyc';
  const expiresAt = Date.parse('2026-12-05T12:00:00Z');
  const safe = value => String(value ?? '')
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '[url]')
    .replace(/\b[\w.+%-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[email]')
    .replace(/\b(?:Bearer|Basic)\s+\S+/gi, '[authorization]')
    .replace(/\b(?:sk|rk|pk|whsec|acct|cus|pi|pm|seti|tok|btoken|ba|card|link|cs|req|prod|dp|in|tr|txn|po|price|evt|secret|client_secret)_[a-z0-9_-]{6,}\b/gi, '[identifier]')
    .replace(/\b\d{9,}\b/g, '[number]')
    .replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, ' ')
    .slice(0, 800);
  const requestId = value => /^req_[A-Za-z0-9]+$/.test(value ?? '') ? value : null;
  const tag = value => /^[A-Za-z_][A-Za-z0-9_.\[\]-]{0,140}$/.test(value ?? '') ? safe(value) : null;
  const log = payload => console.log('SANDBOX_EXPRESS_V2_DIAGNOSTIC', JSON.stringify(payload));
  if (!process.exitCode && env[flag] === run && Date.now() < expiresAt) {
    const key = env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY;
    if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== branch ||
        env.STRIPE_MODE !== 'test' || env.OFFICIAL_AUCTION_SANDBOX !== 'enabled' ||
        env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF !== db ||
        env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') !== 'https://' + db + '.supabase.co' ||
        env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM !== sandbox ||
        !/^[rs]k_test_[A-Za-z0-9]{8,}$/.test(key ?? '')) {
      throw new Error('v2 Express diagnostic refused: Preview boundary validation failed.');
    }
    const { default: Stripe } = await import('stripe');
    const stripe = new Stripe(key, { timeout: 15_000, maxNetworkRetries: 0 });
    const provider = await Promise.allSettled([stripe.accounts.retrieve(null), stripe.balance.retrieve()]);
    if (provider[0].status !== 'fulfilled' || provider[1].status !== 'fulfilled' ||
        provider[0].value.id !== sandbox || provider[1].value.livemode !== false) {
      throw new Error('v2 Express diagnostic refused: Sandbox account or test mode could not be verified.');
    }
    const v2 = stripe.v2.core;
    const opts = phase => ({ apiVersion: '2026-11-18.preview', idempotencyKey: 'soldkicks_' + run + '_' + phase });
    let fixture;
    let phase = 'create';
    let linkPassed = false;
    try {
      fixture = await v2.accounts.create({
        contact_email: 'soldkicks-express-fixture@example.com',
        display_name: 'SoldKicks synthetic v2 recipient fixture',
        dashboard: 'express',
        identity: {country: 'us'},
        defaults: { responsibilities: {fees_collector:'application', losses_collector:'application'} },
        configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: {requested:true} } } } },
        include: ['configuration.recipient','identity','defaults','requirements'],
        metadata: { soldkicks_sandbox_qa: run },
      }, opts(phase));
      phase = 'verify';
      const responsibility = fixture.defaults?.responsibilities;
      const config = fixture.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status;
      if (!/^acct_[A-Za-z0-9]+$/.test(fixture.id) || fixture.id === sandbox ||
          fixture.livemode !== false || fixture.object !== 'v2.core.account' ||
          fixture.metadata?.soldkicks_sandbox_qa !== run || fixture.dashboard !== 'express' ||
          fixture.applied_configurations?.length !== 1 || fixture.applied_configurations[0] !== 'recipient' ||
          responsibility?.fees_collector !== 'application' || responsibility?.losses_collector !== 'application' ||
          fixture.identity?.country?.toLowerCase() !== 'us' || !['pending','inactive','restricted','unsupported','active','unrequested'].includes(config)) {
        throw new Error('Account did not match the requested Sandbox recipient configuration.');
      }
      log({phase, status:200, dashboard:'express', transfersStatus:config, livemode:false});
      phase = 'account-link';
      const link = await v2.accountLinks.create({
        account: fixture.id,
        use_case: { type:'account_onboarding', account_onboarding: {
          configurations:['recipient'], refresh_url:'https://example.com/qa/refresh', return_url:'https://example.com/qa/return',
        } },
      }, opts(phase));
      // The link is never printed, visited, or sent to anyone.
      const url = new URL(link.url);
      if (link.object !== 'v2.core.account_link' || link.account !== fixture.id || link.livemode !== false ||
          url.protocol !== 'https:' || !['accounts.stripe.com','connect.stripe.com'].includes(url.hostname)) {
        throw new Error('Stripe onboarding link did not match the documented response.');
      }
      linkPassed = true;
      log({phase, status:200, linkCreated:true});
    } catch (e) {
      log({phase, status:Number(e?.statusCode)||null, code:tag(e?.raw?.code??e?.code),
        param:tag(e?.raw?.param??e?.param), requestId:requestId(e?.requestId??e?.raw?.requestId),
        message:safe(e?.raw?.message??e?.message)});
    } finally {
      if (fixture && /^acct_[A-Za-z0-9]+$/.test(fixture.id) && fixture.id !== sandbox &&
          fixture.livemode === false && fixture.metadata?.soldkicks_sandbox_qa === run &&
          fixture.applied_configurations?.length === 1 && fixture.applied_configurations[0] === 'recipient') {
        try {
          const closed = await v2.accounts.close(fixture.id,{applied_configurations:['recipient']},opts('close'));
          if (closed.id !== fixture.id || closed.closed !== true || closed.livemode !== false) {
            throw new Error('Closed status could not be confirmed.');
          }
          log({phase:'close', status:200, fixtureClosed:true, linkCreated:linkPassed});
        } catch (e) {
          log({phase:'close', status:Number(e?.statusCode)||null, code:tag(e?.raw?.code??e?.code),
            requestId:requestId(e?.requestId??e?.raw?.requestId), message:safe(e?.raw?.message??e?.message)});
          throw new Error('Synthetic diagnostic account cleanup could not be verified.');
        }
      } else if (fixture) {
        throw new Error('An unexpected response prevented verification or cleanup.');
      }
    }
  }
}
