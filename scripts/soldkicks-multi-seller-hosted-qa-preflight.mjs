// Offline verifier for structured, REDACTED observations from platform
// connectors. No requests, environment pulls, decryption, or payment actions.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

const branch='soldkicks-open-seller-auctions';
const sandboxRef='uorfkmptxsgwdkezacyc';
const sandboxPlatform='acct_1UhOA1LgC2aFSiLC';
const oldAccount='acct_1Ujk8ALgC2nAxcaz';
const livePlatform='acct_1UhWcfL3kS8Xmdg8';
const liveSeller='acct_1Uk6uMQ6vSdwFPCm';
const shaPattern=/^[a-f0-9]{40}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hosted=/^https:\/\/soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$/;
const names=['NEXT_PUBLIC_APP_URL','NEXT_PUBLIC_SUPABASE_URL','NEXT_PUBLIC_SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY','STRIPE_MODE',
  'SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX','SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_BROWSER',
  'SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM','SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY',
  'SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PUBLISHABLE_KEY','SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WEBHOOK_SECRET',
  'SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WORKER_SECRET'];
const secrets=new Set(['SUPABASE_SERVICE_ROLE_KEY','SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY',
  'SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WEBHOOK_SECRET','SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_WORKER_SECRET']);
const paths=Object.freeze({
  worker:'/api/internal/auction-multi-seller-sandbox-worker',
  webhook:'/api/webhooks/stripe-auction-multi-seller-sandbox',
  person:'/api/live/direct-auction-sandbox/winner-auth',
});
const requiredEvents=['payment_intent.canceled','payment_intent.succeeded'];
function sameEvents(events){
  return Array.isArray(events)&&[...events].sort().join(',')===requiredEvents.join(',');
}
function distinctFixtures(rows){
  return Array.isArray(rows)&&rows.length===2&&
    new Set(rows.map(x=>x?.accountId)).size===2&&new Set(rows.map(x=>x?.profileId)).size===2&&rows.every(x=>
      /^acct_[A-Za-z0-9]{4,120}$/.test(x?.accountId??'')&&uuid.test(x?.profileId??'')&&
      ![oldAccount,livePlatform,liveSeller,sandboxPlatform].includes(x.accountId)&&
      x.providerAttested===true&&x.databaseApproved===true&&x.testMode===true);
}
function rpcReady(db){
  const ops=['assert_scope','browser_actor','browser_draft','read_exact_room_round','acquire_mapped_round',
    'read_exact_claim','reserve_provider_lane','bind_provider_intent','read_winner_auth_claim','reserve_winner_auth',
    'consume_verified_terminal','release_paid_room'];
  return Array.isArray(db?.serviceOnlyOperations)&&new Set(db.serviceOnlyOperations).size===ops.length&&ops.every(op=>db?.serviceOnlyOperations.includes(op));
}
export function inspectMultiSellerHostedQA(evidence={},expectedSha){
  const failures=[];
  const need=(good,code)=>{if(!good)failures.push(code);};
  const {deployment:d,config:c,db,sandboxStripe:p,callbacks:w}=evidence;
  const host=d?.generatedOrigin;
  need(shaPattern.test(expectedSha??'')&&d?.sha===expectedSha,'exact_commit_unverified');
  need(d?.branch===branch&&d?.environment==='preview'&&d?.state==='READY'&&hosted.test(host??'')&&
    d?.protected===true&&d?.isProductionAlias===false,'protected_preview_unverified');
  const env=Array.isArray(c?.entries)?c.entries:[];
  for(const name of names){
    const matches=env.filter(x=>x?.name===name&&x.branch===branch&&
      Array.isArray(x.targets)&&x.targets.length===1&&x.targets[0]==='preview');
    need(matches.length===1&&(!secrets.has(name)||matches[0].sensitive===true),'branch_scope_'+name);
  }
  need(c?.effectiveProjectRef===sandboxRef&&c.stripeMode==='test'&&c.effectiveAppOrigin===host&&
    c.sandboxEnabled===true&&c.browserMode==='rehearsal'&&c.liveFlagsOff===true,'effective_preview_scope_unverified');
  need(c?.keyModeVerified==='test'&&c.publishableModeVerified==='test'&&c.distinctCredentialLanes===true,
    'effective_test_credentials_unverified');
  need(db?.projectRef===sandboxRef&&db.namespace==='soldkicks_auction_multi_test'&&db.withoutBrowserPrivileges===true&&
    db.scopeState==='sandbox_verified'&&db.scopeOrigin===host&&db.platformId===sandboxPlatform&&rpcReady(db),
    'sandbox_database_attestation_unverified');
  need(p?.platformId===sandboxPlatform&&p.livemode===false&&distinctFixtures(p.sellers),'two_sandbox_merchants_unverified');
  const dest=p?.endpoint;
  need(dest?.origin===host&&dest?.path===paths.webhook&&dest.status==='enabled'&&dest.connect===true&&
    dest.livemode===false&&sameEvents(dest.events)&&dest.protectionBypassScoped===true,'signed_connect_destination_unverified');
  need(w?.workerPath===paths.worker&&w.winnerAuthPath===paths.person&&w.winnerAuthOrigin===host&&
    w.onlySandboxBrowserBindings===true&&w.signedRouteRejectsUnsigned===true,'sandbox_worker_and_3ds_routes_unverified');
  need(w?.buyerSetupVerifiedSameOrigin===true&&w.buyerSetupReturnVerifiedSameRoom===true,
    'sandbox_buyer_setup_or_return_unverified');
  // No credential values, account IDs, URL strings or input data in output.
  return {state:failures.length?'BLOCKED':'READY_TO_REHEARSE',failures,rehearsalExecuted:false,networkActions:0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let outcome;
  try{
    const [path,expected]=process.argv.slice(2);
    if(!path||!shaPattern.test(expected??''))throw Error('Invalid preflight input');
    const bytes=await readFile(path);
    if(bytes.length>128_000)throw Error('Invalid preflight input');
    outcome=inspectMultiSellerHostedQA(JSON.parse(bytes.toString('utf8')),expected);
  }catch{outcome={state:'BLOCKED',failures:['invalid_redacted_evidence'],rehearsalExecuted:false,networkActions:0};}
  process.exitCode=outcome.state==='READY_TO_REHEARSE'?0:1;
  process.stdout.write(JSON.stringify(outcome)+'\n');
}
