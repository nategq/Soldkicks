// Keep these checks in front of any Stripe request or service-role DB call.
const productionProject='aloahvgxogdhyflipppr';
export function isolatedOfficialAuctionSandbox(env:Readonly<Record<string,string|undefined>>,origin:string){
  const ref=env.OFFICIAL_AUCTION_SANDBOX_DATABASE_REF;
  const stripeKey=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY;
  const stripeAccount=env.OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM;
  if(env.VERCEL_ENV!=='preview'||env.OFFICIAL_AUCTION_SANDBOX!=='enabled'||env.STRIPE_MODE!=='test'||
    !ref||!/^[a-z0-9]{20}$/.test(ref)||ref===productionProject||
    env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'')!=='https://'+ref+'.supabase.co'||
    !stripeKey||!/^[rs]k_test_[A-Za-z0-9]{8,}$/.test(stripeKey)||
    !stripeAccount||!/^acct_[A-Za-z0-9]+$/.test(stripeAccount)||
    ![env.VERCEL_URL,env.VERCEL_BRANCH_URL].some(host=>host&&
      /^[a-z0-9-]+\.vercel\.app$/.test(host)&&origin==='https://'+host))return null;
  return {stripeKey,stripeAccount};
}
