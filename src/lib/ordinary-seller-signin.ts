// This fixed intent controls navigation only. It never grants seller access.
export const ordinarySellerEntry='buy-now-seller';
export const ordinarySellerSignIn='/login?entry='+ordinarySellerEntry;
export function ordinarySellerReturnPath(entry:unknown) {
  return entry===ordinarySellerEntry?'/sell/ordinary':null;
}

export const ordinarySellerSignUp=ordinarySellerSignIn+'&signup=1';

// Metadata is user-editable and selects only a fixed destination. The setup
// page and API still enforce authenticated eligibility and Stripe verification.
export function ordinarySellerVerifiedEmailDestination(
  flow:unknown, entry:unknown, emailConfirmed:unknown, enabled:boolean,
) {
  return flow==='signup'&&typeof emailConfirmed==='string'&&emailConfirmed!==''&&enabled
    ?ordinarySellerReturnPath(entry):null;
}
