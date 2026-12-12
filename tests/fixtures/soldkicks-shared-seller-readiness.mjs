// Read-model contract only. Never use these labels to authorize a Stripe call,
// order, listing publication, migration, or account adoption.
const uid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);
const account=x=>typeof x==='string'&&/^acct_[A-Za-z0-9]{4,120}$/.test(x);
const sha=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const checkedWithinMs=15*60*1000;
const target={
 live:{platform:'acct_1UhWcfL3kS8Xmdg8',ref:'aloahvgxogdhyflipppr'},
 test:{platform:'acct_1UhOA1LgC2aFSiLC',ref:'uorfkmptxsgwdkezacyc'},
};
function state(listing,connection,fixedPrice,auction){
 return Object.freeze({listing,connection,fixedPrice,auction});
}
const unavailable=state('unavailable','unavailable','unavailable','unavailable');
function recent(at,now){
 const date=Date.parse(at);
 return typeof at==='string'&&Number.isFinite(date)&&date<=now&&now-date<=checkedWithinMs;
}
function readiness(e,now,scope){
 return e?.mode===scope.mode&&e.deploymentSha===scope.deploymentSha&&e.enabled===true&&
  recent(e.checkedAt,now);
}
function proofMatches(b,provider,actor,scope,now){
 return uid(b?.sellerId)&&b.sellerId===actor&&account(b.accountId)&&b.accountId!==scope.platform&&
  b.platform===scope.platform&&b.mode===scope.mode&&b.ownershipVerified===true&&recent(b.checkedAt,now)&&
  provider?.accountId===b.accountId&&provider.platform===scope.platform&&provider.mode===scope.mode&&
  provider.profileId===actor&&provider.country==='US'&&provider.dashboard==='full'&&
  provider.feesPayer==='account'&&provider.lossesPayer==='stripe'&&provider.requirementCollection==='stripe'&&
  provider.chargesEnabled===true&&provider.payoutsEnabled===true&&provider.cardPaymentsActive===true&&
  provider.requirementsReady===true&&recent(provider.checkedAt,now);
}
export function readSharedSellerReadiness({scope,actor,ordinary,provider,auction,fixedRelease,auctionRelease,now}={}){
 const t=Object.hasOwn(target,scope?.mode)?target[scope.mode]:null;
 if(!t||scope.databaseRef!==t.ref||scope.platform!==t.platform||!sha(scope.deploymentSha)||
   !Number.isFinite(now)||!uid(actor?.id)||actor.emailVerified!==true||actor.anonymous!==false||
   actor.tradeRestricted!==false||actor.officialOrLegacyOrPilot!==false)return unavailable;
 if(!ordinary||ordinary.sellerId!==actor.id||ordinary.mode!==scope.mode||ordinary.platform!==scope.platform)
   return state('unavailable','not_verified','blocked','not_enrolled');
 const listing=ordinary.profileVerified===true?'verified':'unavailable';
 if(!proofMatches(ordinary,provider,actor.id,scope,now))
   return state(listing,ordinary.accountId?'review_required':'not_verified','blocked','not_enrolled');
 // Full dashboard direct charging and account verification are not proof
 // that carrier acceptance can actually gate seller withdrawals.
 const fixed=readiness(fixedRelease,now,scope)&&
   fixedRelease.accountId===ordinary.accountId&&fixedRelease.directCharges===true&&
   fixedRelease.commissionBps===700&&fixedRelease.verifiedCarrierPayoutControl===true
   ?'evidence_verified':'blocked';
 if(!auction)return state(listing,'connection_evidence_matches',fixed,'not_enrolled');
 if(auction.sellerId!==actor.id||auction.platform!==scope.platform||auction.mode!==scope.mode||
   auction.accountId!==ordinary.accountId)return state(listing,'review_required','blocked','review_required');
 if(auction.optInVerified!==true||auction.commissionBps!==700||!recent(auction.checkedAt,now))
   return state(listing,'connection_evidence_matches',fixed,'review_required');
 const auctionStatus=readiness(auctionRelease,now,scope)&&auctionRelease.accountId===ordinary.accountId&&
    auctionRelease.signedSettlement===true&&auctionRelease.scheduler===true&&auctionRelease.browser===true
     ?'evidence_verified':'blocked';
 return state(listing,'connection_evidence_matches',fixed,auctionStatus);
}
