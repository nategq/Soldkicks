import Stripe from 'stripe';

const env=process.env;
if(env.VERCEL_ENV==='production'&&env.OFFICIAL_LIVE_CHECKOUT_ENABLED==='true'){
  const expected='acct_1UhWcfL3kS8Xmdg8';
  const key=env.STRIPE_LIVE_SECRET_KEY?.trim();
  if(env.STRIPE_MODE!=='test'||env.LIVE_AUCTION_AUTOPAY_ENABLED==='true'||
    !/^(?:rk|sk)_live_/.test(key??'')||!env.STRIPE_LIVE_CHECKOUT_WEBHOOK_SECRET?.trim().startsWith('whsec_')){
    throw new Error('Official-only launch requires marketplace test mode, auto-capture off, and live account checkout credentials.');
  }
  const stripe=new Stripe(key,{timeout:12_000,maxNetworkRetries:1});
  let session;
  let stage='verify-account';
  try{
    const account=await stripe.accounts.retrieve();
    if(account.id!==expected||!account.charges_enabled||!account.payouts_enabled)throw new Error('Wrong or inactive account');
    stage='create-unpaid-checkout';
    session=await stripe.checkout.sessions.create({
      mode:'payment',allowed_payment_method_types:['card'],
      line_items:[{quantity:1,price_data:{currency:'usd',unit_amount:100,product_data:{name:'SoldKicks Official checkout verification (do not pay)'}}}],
      shipping_address_collection:{allowed_countries:['US']},
      success_url:'https://soldkicks.com/profile',cancel_url:'https://soldkicks.com/profile',
      metadata:{purpose:'soldkicks_official_live_no_charge_preflight'},
    });
    // Do not print, open or return the unpaid payment URL.
    stage='verify-unpaid-session';
    if(!session.livemode||session.status!=='open'||session.payment_status!=='unpaid'){
      throw new Error('Unexpected Official verification session');
    }
  }catch(error){
    const code=typeof error?.code==='string' && /^[a-z0-9_]{1,50}$/.test(error.code)?error.code:'unknown';
    console.error('Official live checkout verification did not pass',stage,error instanceof Error?error.name:'unknown',code);
    process.exitCode=1;
  }finally{
    if(session?.status==='open'){
      try{
        const expired=await stripe.checkout.sessions.expire(session.id);
        if(expired.status!=='expired'||expired.payment_status!=='unpaid')throw new Error('Verification session not closed');
      }catch{
        console.error('Could not confirm expiry of the unpaid Official verification session');
        process.exitCode=1;
      }
    }
  }
  if(!process.exitCode)console.log('SoldKicks Official-only preflight passed: live account verified; unpaid card checkout created and expired.');
}
