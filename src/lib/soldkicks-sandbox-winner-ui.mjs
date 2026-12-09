const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(x);

export const sandboxWinnerAuthenticationEndpoint='/api/live/direct-auction-sandbox/winner-auth';

export function sandboxWinnerSeat(view,roomId){
 return view?.testMode===true&&view.payments===true&&view.role==='buyer'&&view.state==='settling'&&
   view.roomId===roomId&&uuid(roomId)&&uuid(view.roundId)?{roomId,roundId:view.roundId}:null;
}

// The only response allowed to reach Stripe.js is the exact successful
// explicit 'start' response. Never decode secrets for a status poll.
export function readSandboxWinnerChallenge(payload){
 if(!payload||Object.keys(payload).sort().join(',')!=='clientSecret,publishableKey,state,stripeAccount'||
    payload.state!=='authentication_required'||
    typeof payload.publishableKey!=='string'||!/^pk_test_[A-Za-z0-9]{16,}$/.test(payload.publishableKey)||
    typeof payload.stripeAccount!=='string'||!/^acct_[A-Za-z0-9]{4,120}$/.test(payload.stripeAccount)||
    typeof payload.clientSecret!=='string'||!/^pi_[A-Za-z0-9_]{4,120}_secret_[A-Za-z0-9]{8,160}$/.test(payload.clientSecret))
   return null;
 return {clientSecret:payload.clientSecret,publishableKey:payload.publishableKey,stripeAccount:payload.stripeAccount};
}
