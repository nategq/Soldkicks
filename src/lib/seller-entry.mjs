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

export const sellerSetupSteps=[
  'Confirm your SoldKicks seller profile.',
  'Verify your identity securely on Stripe.',
  'Connect your payout account on Stripe.',
  'Start selling when independent checkout is available.',
];
