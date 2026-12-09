// Pure staged policy. Inputs are trusted server-side session, database and
// Stripe readback ports. The outputs do not grant permission to move money.
const platform='acct_1UhWcfL3kS8Xmdg8';
const scope='soldkicks_live_direct_marketplace_v1';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const stripeAccount=x=>typeof x==='string'&&/^acct_[A-Za-z0-9]{4,120}$/.test(x)&&x!==platform;
const denied=()=>({state:'unavailable',paymentsEnabled:false});
const outcome=state=>({state,paymentsEnabled:false});
const clearRequirements=r=>r?.disabled_reason===null&&
  ['currently_due','past_due','pending_verification'].every(k=>Array.isArray(r[k])&&r[k].length===0);

function classify(binding,evidence){
  const a=evidence?.account;
  if(evidence?.livemode!==true||evidence.platformAccountId!==platform||a?.livemode===false||
    a?.id!==binding.accountId||a.metadata?.profile_id!==binding.sellerId||
    a.metadata?.soldkicks_direct_scope!==scope)return 'unavailable';
  if(a.type!=='standard'||a.country!=='US'||a.controller?.stripe_dashboard?.type!=='full'||
    a.controller?.requirement_collection!=='stripe'||a.controller?.fees?.payer!=='account'||
    a.controller?.losses?.payments!=='stripe')return 'incompatible_account';
  if(!clearRequirements(a.requirements))return 'verification_required';
  if(a.details_submitted!==true||a.charges_enabled!==true||a.payouts_enabled!==true||
    a.capabilities?.card_payments!=='active'||a.capabilities?.transfers!=='active')
    return 'capabilities_pending';
  return 'eligible';
}

function exactBinding(row,id){
  return row?.sellerId===id&&stripeAccount(row.accountId)&&row.scope===scope&&
    row.kind==='independent'&&row.approved===true&&row.tradeAllowed===true;
}

export function buildMultiSellerAuctionRouting({readVerifiedSeller,readSellerBinding,readFrozenAuctionSeller,readLiveAccount}={}){
  const configured=[readVerifiedSeller,readSellerBinding,readFrozenAuctionSeller,readLiveAccount].every(f=>typeof f==='function');
  const read=async binding=>classify(binding,await readLiveAccount(binding.accountId));
  return {
    // No browser-provided profile or Stripe account is accepted.
    async eligibility(){
      if(!configured)return denied();
      try{
        const user=await readVerifiedSeller();
        if(!uuid(user?.id)||user.emailVerified!==true||user.isAnonymous!==false)return denied();
        const binding=await readSellerBinding(user.id);
        if(!exactBinding(binding,user.id))return outcome('enrollment_required');
        return outcome(await read(binding));
      }catch{return denied();}
    },
    // Internal worker locators only. A mutable current seller account cannot
    // replace the seller/account frozen into the existing auction.
    async resolveAuction({roomId,roundId}={}){
      if(!configured||!uuid(roomId)||!uuid(roundId))return denied();
      try{
        const auction=await readFrozenAuctionSeller({roomId,roundId});
        if(auction?.roomId!==roomId||auction.roundId!==roundId||auction.immutable!==true||
          auction.kind!=='independent'||!uuid(auction.sellerId)||!stripeAccount(auction.accountId))return denied();
        const binding=await readSellerBinding(auction.sellerId);
        if(!exactBinding(binding,auction.sellerId)||binding.accountId!==auction.accountId)return denied();
        const state=await read(binding);
        return state==='eligible'?{...outcome(state),sellerId:auction.sellerId,sellerAccount:auction.accountId,
          commissionBasisPoints:700}:outcome(state);
      }catch{return denied();}
    },
  };
}
