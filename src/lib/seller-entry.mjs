// Navigation only; never grants seller, pilot, or payment access.
export const sellerSetupPath='/profile?view=seller';
export const sellerInformationPath='/seller-guide';
export const sellerStudioPath='/sell';
export const sellerEntryResolverPath='/sell/setup';

export function sellerNavigationPath(signedIn){
  return signedIn===true?sellerEntryResolverPath:sellerInformationPath;
}

export function sellerEntry(signedIn,sellerVerified){
  if(signedIn!==true)return {href:sellerInformationPath,label:'Become a Seller'};
  return sellerVerified===true
    ?{href:sellerStudioPath,label:'Open Seller Studio'}
    :{href:sellerSetupPath,label:'Become a Seller'};
}

// A confirmed signup choice can only select this fixed navigation destination.
// User-editable metadata is never used to grant seller eligibility.
export function sellerSignupDestination(flow,user,sessionUser){
  return flow==='signup'&&typeof user?.id==='string'&&user.id!==''&&user.id===sessionUser?.id&&
    user.is_anonymous!==true&&typeof user.email_confirmed_at==='string'&&user.email_confirmed_at!==''&&
    user.user_metadata?.signup_intent==='seller'?sellerSetupPath:null;
}

export const sellerSetupSteps=[
  'Confirm your SoldKicks seller profile.',
  'Verify your identity securely on Stripe.',
  'Connect your payout account on Stripe.',
  'Start selling when independent checkout is available.',
];
