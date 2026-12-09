// Existing, independently verified test identities; never live enrollment provenance.
export const dedicatedSellerFixtures=Object.freeze([
  Object.freeze({sellerId:'19ea7346-52ca-45c4-a575-f898fd04ed5d',accountId:'acct_1Ujk8ALgC2nAxcaz',
    marker:'soldkicks_sandbox_direct_onboarding_v1'}),
  Object.freeze({sellerId:'896d353c-2422-4a5e-9f5e-a4e276fc514b',accountId:'acct_1UkZ7LLgC2TriSn5',
    marker:'soldkicks_sandbox_dashboard_fixture_v1'}),
]);
export function dedicatedSellerFixture(sellerId,accountId){
  return dedicatedSellerFixtures.find(f=>f.sellerId===sellerId&&f.accountId===accountId)??null;
}
export function conflictsWithDedicatedSeller(sellerId,accountId){
  return dedicatedSellerFixtures.some(f=>(f.sellerId===sellerId)!==(f.accountId===accountId));
}
