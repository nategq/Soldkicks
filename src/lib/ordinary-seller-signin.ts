// This fixed intent controls navigation only. It never grants seller access.
export const ordinarySellerEntry='buy-now-seller';
export const ordinarySellerSignIn='/login?entry='+ordinarySellerEntry;
export function ordinarySellerReturnPath(entry:unknown) {
  return entry===ordinarySellerEntry?'/sell/ordinary':null;
}
