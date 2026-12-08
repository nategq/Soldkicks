// A Next shell must not expose the paid-auction browser projection until
// the service-only room projection, buyer readiness, signed settlement and
// reviewed production ports can be assembled. No environment variable can
// turn this on and legacy auctions keep their separate existing behavior.
export function directAuctionPanelAvailable():boolean{
  return false;
}
