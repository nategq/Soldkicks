// Explicitly opted-in QA on the isolated preview branch. Every Stripe call
// uses a test key from that branch. No real addresses, card data or recipients.


const env=process.env;
const branch='soldkicks-official-auctions-sandbox-foundation';
const run='qa20261204p1';
const attempt='qa20261204p2';
const stripeAccount='acct_1UhOA1LgC2aFSiLC';
const database='uorfkmptxsgwdkezacyc';
if(env.SOLDKICKS_ISOLATED_QA_REQUEST===attempt&&env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF===branch){
  const key=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY;
  if(env.STRIPE_MODE!=='test'||env.OFFICIAL_AUCTION_SANDBOX!=='enabled'||
    env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF!==database||
    env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')!=='https://'+database+'.supabase.co'||
    env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM!==stripeAccount||
    !/^[rs]k_test_[a-zA-Z0-9]{8,}$/.test(key??'')){
    throw new Error('Isolated QA did not pass the test-environment guards.');
  }
  const {default:Stripe}=await import('stripe');
  const stripe=new Stripe(key,{timeout:10_000,maxNetworkRetries:0});
  const [platform,balance]=await Promise.all([stripe.accounts.retrieve(null),stripe.balance.retrieve()]);
  if(platform.id!==stripeAccount||balance.livemode!==false)throw new Error('QA account was not confirmed as test-only.');

  // A unique test object is an atomic one-time gate. Do not delete the marker
  // or retry a partially completed run using another ID without reconciliation.
  const marker='prod_soldkicks_sandbox_'+attempt;
  let claimed=false;
  try{
    const product=await stripe.products.create({id:marker,name:'SoldKicks synthetic QA marker',active:false,metadata:{soldkicks_sandbox_qa:run}});
    if(product.livemode!==false||product.id!==marker)throw new Error('run marker mismatch');
    claimed=true;
  }catch(error){
    if(error?.code==='resource_already_exists')console.log('SKIP isolated Sandbox QA: already claimed.');
    else throw new Error('Could not claim the one-time Sandbox QA run.');
  }
  if(claimed){
    const failed=[];
    const stages=['create checkout', 'create Express account'];
    const fixtures=await Promise.allSettled([
      (async()=>{
        let session;
        try{
          session=await stripe.checkout.sessions.create({
            mode:'payment',payment_method_types:['card'],
            line_items:[{quantity:2,price_data:{currency:'usd',unit_amount:9000,product_data:{name:'Synthetic US size 9 fixture'}}}],
            success_url:'https://example.com/qa/success',cancel_url:'https://example.com/qa/cancel',
            metadata:{soldkicks_sandbox_qa:run},
          },{idempotencyKey:'soldkicks_'+run+'_quantity'});
          if(session.livemode!==false||session.amount_total!==18000||session.payment_status!=='unpaid')throw new Error('test quantity total mismatch');
          stages[0]='read item quantity';
          const lines=await stripe.checkout.sessions.listLineItems(session.id,{limit:2});
          if(lines.data.length!==1||lines.data[0].quantity!==2||lines.data[0].amount_total!==18000)throw new Error('unexpected checkout line items');
          stages[0]='expire unpaid checkout';
          const ended=await stripe.checkout.sessions.expire(session.id,{}, {idempotencyKey:'soldkicks_'+run+'_expire'});
          if(ended.livemode!==false||ended.status!=='expired'||ended.payment_status!=='unpaid')throw new Error('test session did not expire unpaid');
          session=undefined;
        }finally{
          if(session?.livemode===false)await stripe.checkout.sessions.expire(session.id).catch(()=>{});
        }
      })(),
      (async()=>{
        let account;
        try{
          account=await stripe.accounts.create({
            type:'express',country:'US',
            capabilities:{card_payments:{requested:true},transfers:{requested:true}},
            metadata:{soldkicks_sandbox_qa:run},
          },{idempotencyKey:'soldkicks_'+run+'_connect_us'});
          if(account.country!=='US'||account.charges_enabled!==false||account.payouts_enabled!==false)throw new Error('fresh profile was not pending');
          stages[1]='open onboarding link';
          const link=await stripe.accountLinks.create({
            account:account.id,type:'account_onboarding',
            refresh_url:'https://example.com/qa/refresh',return_url:'https://example.com/qa/return',
          },{idempotencyKey:'soldkicks_'+run+'_connect_link'});
          if(link.object!=='account_link'||new URL(link.url).hostname!=='connect.stripe.com')throw new Error('onboarding link mismatch');
        }finally{
          if(account?.metadata?.soldkicks_sandbox_qa===run)try{await stripe.accounts.del(account.id);}catch{console.error('Synthetic Sandbox account cleanup needs review.');}
        }
      })(),
    ]);
    for(const [i,result] of fixtures.entries()){
      const name=i===0?'Stripe test quantity and expired unpaid checkout':'Stripe Connect test US account and onboarding link';
      if(result.status==='fulfilled')console.log('PASS '+name+'.');
      else {
        failed.push(name);
        const e=result.reason;
        const tag=x=>/^[a-zA-Z_]{1,70}$/.test(x??'')?x:'none';
        const category=/signed up for Connect|enable Connect|not configured for Connect|register.*platform/i.test(e?.message??'')?'Connect platform setup required'
          :/idempotency/i.test(e?.message??'')?'idempotency replay mismatch'
          :/no such/i.test(e?.message??'')?'named test resource not found'
          :/unsupported|not supported/i.test(e?.message??'')?'request not supported in this context'
          :/expired|already complete/i.test(e?.message??'')?'session not open'
          :'provider declined fixture or verification did not match';
        console.error('FAIL '+name+' at '+stages[i]+' ('+(Number(e?.statusCode)||'verification')+', '+tag(e?.code)+', '+tag(e?.param)+'): '+category+'.');
      }
    }
    try{
      const first=await stripe.products.retrieve('prod_soldkicks_sandbox_'+run);
      const list=await stripe.paymentIntents.list({limit:30,created:{gte:first.created}});
      const auction=list.data.filter(i=>i.livemode===false&&i.amount===1000&&i.metadata?.soldkicks_flow==='official_auction_sandbox_v1');
      if(auction.length===1){
        const a=auction[0];
        const status=['canceled','requires_capture','succeeded','requires_payment_method','processing'].includes(a.status)?a.status:'other';
        console.log('Sandbox auction reconciliation: '+status+', received '+a.amount_received+' test cents. No capture was retried.');
      }else console.log('Sandbox auction reconciliation: unique winning test intent not found; no capture was retried.');
    }catch{console.log('Sandbox auction reconciliation could not read the prior attempt; no capture was retried.');}
    if(failed.length)process.exitCode=1;
  }
}
