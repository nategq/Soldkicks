// Dormant provider port for the production candidate. No route, environment
// key reads, default platform fallback, or activation. Factory ports are trusted
// server dependencies; resolveSeller must use the private due-round and pilot ledgers.
import {isDefinitiveAuctionDecline} from './soldkicks-live-direct-auction-timer-worker.mjs';

export function buildApprovedSellerAuctionProvider({stripe,platformAccountId,resolveSeller}){
  const acct=/^acct_[A-Za-z0-9]{4,120}$/;
  async function requireBoundAccount(options,roundId){
    const account=options?.stripeAccount;
    if(!acct.test(account??'')||account===platformAccountId||!acct.test(platformAccountId??''))
      throw Error('Independent seller account required');
    const binding=await resolveSeller(roundId,account);
    if(!binding||binding.sellerAccount!==account||binding.approved!==true||typeof binding.profileId!=='string')
      throw Error('Auction seller is not bound and approved');
    const a=await stripe.accounts.retrieve(account);
    if(a.id!==account||a.type!=='standard'||a.country!=='US'||a.charges_enabled!==true||
      a.payouts_enabled!==true||a.details_submitted!==true||
      a.metadata?.profile_id!==binding.profileId||a.metadata?.soldkicks_direct_scope!=='soldkicks_live_direct_pilot_v1'||
      a.capabilities?.card_payments!=='active'||a.capabilities?.transfers!=='active'||
      a.controller?.requirement_collection!=='stripe'||a.requirements?.disabled_reason!==null||
      !['currently_due','past_due','pending_verification'].every(k=>Array.isArray(a.requirements[k])&&a.requirements[k].length===0)||
      a.controller?.stripe_dashboard?.type!=='full'||a.controller?.losses?.payments!=='stripe'||
      a.controller?.fees?.payer!=='account')throw Error('Auction seller is not eligible for direct payment');
    return account;
  }
  return {
    async createIntent(params,opts){
      const account=await requireBoundAccount(opts,params.metadata?.soldkicks_auction_round);
      const intent=await stripe.paymentIntents.create(params,{stripeAccount:account,idempotencyKey:opts.idempotencyKey});
      return {stripeAccount:account,intent};
    },
    async retrieveIntent(id,opts){
      const scope=opts?.stripeAccount;
      if(!acct.test(scope??'')||scope===platformAccountId)throw Error('Independent seller account required');
      const intent=await stripe.paymentIntents.retrieve(id,{}, {stripeAccount:scope});
      return {stripeAccount:scope,intent};
    },
    async cancelDefinitiveDecline(id,claim,opts){
      const {intent:before}=await this.retrieveIntent(id,opts);
      if(before?.id!==id||before.livemode!==true||before.customer!==claim.customerId||
        before.amount!==claim.amountCents||before.currency!=='usd'||before.application_fee_amount!==claim.feeCents||
        before.capture_method!=='automatic'||before.transfer_data!=null||before.on_behalf_of!=null||
        before.metadata?.soldkicks_auction_round!==claim.roundId||before.metadata?.soldkicks_auction_claim!==claim.claimKey||
        !isDefinitiveAuctionDecline(before,claim))
        return {stripeAccount:opts.stripeAccount,intent:before};
      const account=await requireBoundAccount(opts,claim.roundId);
      const intent=await stripe.paymentIntents.cancel(id,{}, {stripeAccount:account,idempotencyKey:opts.idempotencyKey});
      return {stripeAccount:account,intent};
    },
    async confirmIntent(id,params,opts){
      const {intent:before}=await this.retrieveIntent(id,opts);
      if(before.id!==id||before.livemode!==true||before.status!=='requires_confirmation')
        return {stripeAccount:opts.stripeAccount,intent:before};
      const account=await requireBoundAccount(opts,before.metadata?.soldkicks_auction_round);
      const intent=await stripe.paymentIntents.confirm(id,params,{stripeAccount:account,idempotencyKey:opts.idempotencyKey});
      return {stripeAccount:account,intent};
    },
  };
}
