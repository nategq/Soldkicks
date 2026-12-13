import 'server-only';
import Stripe from 'stripe';
import {ordinaryAccountIncludes,ordinarySellerReady} from './ordinary-buy-now-payments';
import {ordinaryAccountId,ordinaryTermsVersion} from './ordinary-buy-now-onboarding';
import {
  ordinaryStorefrontPreviewLocator,readOrdinaryStorefrontProtectedPreviewFromSandbox,
  type OrdinaryStorefrontProtectedPreview,
} from './ordinary-storefront-preview-attestation';

const accountKeyName = 'SOLDKICKS_ORDINARY_LIVE_SANDBOX_ACCOUNT_KEY';
const sandboxRef = 'uorfkmptxsgwdkezacyc';
const sandboxPlatform = 'acct_1UhOA1LgC2aFSiLC';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const restrictedTestKey = /^rk_test_[A-Za-z0-9]{16,160}$/;

// Only construct this input from the authoritative ordinary room/round and
// seller binding. It is not directly accepted from any browser request.
type PinnedSeller = Readonly<{
  lane:'ordinary_live_room'; sellerId:string; sellerAccountId:string; platformId:string; livemode:false;
  binding:Readonly<{user_id:string; stripe_account_id:string|null; ready:boolean; livemode:boolean; terms_version:string}>;
}>;
type AccountsReader = Readonly<{
  accounts:Pick<Stripe['accounts'],'retrieve'>;
  v2:{core:{accounts:Pick<Stripe['v2']['core']['accounts'],'retrieve'>}};
}>;
type VerifierPorts = Readonly<{
  readAttestation:()=>Promise<OrdinaryStorefrontProtectedPreview|null>;
  makeReader?:(key:string)=>AccountsReader;
}>;
type Blocked = Readonly<{state:'unavailable'|'binding_mismatch'|'platform_mismatch'|'seller_not_ready'|'provider_unavailable'}>;
type Verified = Readonly<{
  state:'sandbox_seller_verified'; platformId:string; sellerId:string; sellerAccountId:string; livemode:false;
}>;

export async function verifyOrdinaryLiveSandboxSeller(
  env:NodeJS.ProcessEnv, pin:PinnedSeller, ports:VerifierPorts,
):Promise<Verified|Blocked> {
  const target=ordinaryStorefrontPreviewLocator(env);
  const key=env[accountKeyName];
  if (!target || env.ORDINARY_LIVE_SANDBOX_ACCOUNT_VERIFY!=='1' || !key || !restrictedTestKey.test(key)
    || Object.entries(env).some(([name,value])=>name!==accountKeyName && value===key))
    return {state:'unavailable'};

  if (pin.lane!=='ordinary_live_room' || pin.platformId!==sandboxPlatform || pin.livemode!==false
    || !uuid.test(pin.sellerId) || !ordinaryAccountId.test(pin.sellerAccountId) || pin.sellerAccountId===sandboxPlatform
    || pin.binding.user_id!==pin.sellerId || pin.binding.stripe_account_id!==pin.sellerAccountId
    || pin.binding.ready!==true || pin.binding.livemode!==false || pin.binding.terms_version!==ordinaryTermsVersion)
    return {state:'binding_mismatch'};

  let proof:OrdinaryStorefrontProtectedPreview|null;
  try { proof=await ports.readAttestation(); } catch { return {state:'unavailable'}; }
  if (proof?.protectedPreview!==true || proof.databaseRef!==sandboxRef || proof.origin!==target.origin
    || proof.projectId!==target.projectId || proof.deploymentId!==target.deploymentId || proof.gitSha!==target.gitSha)
    return {state:'unavailable'};

  try {
    const stripe=ports.makeReader?.(key)??new Stripe(key,{timeout:8000,maxNetworkRetries:0});
    // The SDK's v1 account-self GET identifies the key's own platform; v2
    // retrieve would encode null as a literal account ID. Use v2 only for
    // the explicitly pinned connected account.
    const platform=await stripe.accounts.retrieve(null);
    if (platform?.object!=='account' || platform.id!==sandboxPlatform) return {state:'platform_mismatch'};
    const seller=await stripe.v2.core.accounts.retrieve(pin.sellerAccountId,{include:[...ordinaryAccountIncludes]});
    if (seller?.id!==pin.sellerAccountId || seller.livemode!==false || !ordinarySellerReady(seller,pin.sellerId,false))
      return {state:'seller_not_ready'};
    return {state:'sandbox_seller_verified',platformId:sandboxPlatform,sellerId:pin.sellerId,
      sellerAccountId:pin.sellerAccountId,livemode:false};
  } catch {
    // Do not log or return provider details, credentials, bank information,
    // identity information, or seller account responses.
    return {state:'provider_unavailable'};
  }
}

// Uses the existing signed-cookie Sandbox attestation. There is no route,
// order/dispatch writer, payment side effect, or legacy key fallback here.
export function verifyOrdinaryLiveSandboxSellerFromAuthenticatedPreview(pin:PinnedSeller) {
  return verifyOrdinaryLiveSandboxSeller(process.env,pin,{readAttestation:readOrdinaryStorefrontProtectedPreviewFromSandbox});
}
