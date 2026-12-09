# PR #155: protected Hosted QA preflight (observation only)

No hosted rehearsal is implied by this check. It never sends a webhook,
creates Stripe or Supabase records, submits a bid, handles a payment
credential, or changes deployments. The independent seller rollout stays off.

Run from the exact approved commit, not a moving branch alias:

```sh
node scripts/soldkicks-multi-seller-hosted-qa-preflight.mjs /private/redacted-hosted-qa.json <full-PR-head-SHA>
```

Use only redacted evidence gathered via already authorized read-only views.
Do **not** paste an Environment Variables download, connector dumps, API keys,
webhook signer, protection bypass parameter/value, cookies, worker bearer,
or a client secret in this file, terminal history, GitHub or chat. Each
evidence statement must come from its own authoritative surface.

- **Vercel `deployment`**: `sha, branch, environment, state, generatedOrigin,
  protected, isProductionAlias` from metadata. Require the exact protected
  generated SoldKicks deployment, Preview, READY, and no production alias.
  `config.entries` is a list of `{name, branch, targets, sensitive}` from
  `decrypt:false`, with `sensitive:true` only if confirmed. Inspect
  `config.effectiveProjectRef, stripeMode, effectiveAppOrigin, sandboxEnabled,
  browserMode, liveFlagsOff, keyModeVerified, publishableModeVerified,
  distinctCredentialLanes` only as verified booleans/labels (never raw secrets).
  Branch-variable names or a Ready build alone do not prove effective mode.
  The server requires `NEXT_PUBLIC_APP_URL === https://${VERCEL_URL}`.
  A reusable branch alias or old preview hostname fails. If matching the
  generated URL through secure platform configuration cannot be done on the
  intended deployment, keep the rehearsal blocked. A later reviewed change
  may derive the origin on the server only from Vercel's system VERCEL_URL
  after strict generated SoldKicks hostname, exact Git branch, exact test
  Stripe platform and Sandbox DB checks. Gate every browser, worker and
  callback against that generated origin and the immutable same-origin DB
  attestation. Never use an incoming host, branch alias, production domain,
  client-provided redirect or broad *.vercel.app match.
- **Sandbox Supabase `db`**: `projectRef, namespace, withoutBrowserPrivileges,
  scopeState, scopeOrigin, platformId, serviceOnlyOperations`. Capture only
  the reviewed RPC suffixes, not row dumps. Check actual database location, then
  catalog permissions and the read-only scope assertion
  `soldkicks_auction_multi_test_assert_scope(p_platform,p_origin)`. Never
  install or mutate from this procedure, and never try a similarly named RPC
  on production. `withoutBrowserPrivileges` requires anon/authenticated
  cannot invoke directly and cannot access private tables/schema.
- **Stripe Sandbox `sandboxStripe`**: `platformId, livemode, sellers, endpoint`.
  Each seller record includes accountId, profileId, providerProfileId,
  providerAttested, databaseApproved, and testMode. The providerProfileId is
  the exact profile ID confirmed in Stripe metadata. Match two independently
  approved fixture profiles and connected test sellers. The existing seller
  ending nAxcaz is allowed only for the original profile 19ea…ed5d after
  verifying Stripe Test ownership and the exact Stripe
  soldkicks_onboarding_scope=soldkicks_sandbox_direct_onboarding_v1 marker,
  plus the independently verified private Sandbox DB historical attestation.
  Include the marker and historicalAttestation:true only when readback proves
  them. Neither historical identifier may be paired differently. The
  other merchant ending a8QD9m remains excluded because it belongs to another
  profile. Never use a live platform/merchant or fabricate proof. Endpoint
  metadata is `{origin,path,status,connect,livemode,events,protectionBypassScoped}`.
  Inspect the targeted destination and same generated host using authorized
  metadata, strip the protection query before populating origin/path.
  `protectionBypassScoped` means the correct protected deployment can receive
  Stripe callbacks through the existing authorized transport, not that bypass
  replaces signature verification. Only signed Connect
  `payment_intent.succeeded`/`payment_intent.canceled` belong here.
- **App route verification `callbacks`**:
  `workerPath,winnerAuthPath,winnerAuthOrigin,onlySandboxBrowserBindings,
  signedRouteRejectsUnsigned,buyerSetupVerifiedSameOrigin,
  buyerSetupReturnVerifiedSameRoom`. Verify exact isolated worker path and
  Stripe SDK winner authentication path, with no production or single-seller route
  in browser bindings. An unsigned negative probe can be checked in an approved
  hosted flow; this script performs no request. Require same-origin and same-room
  buyer setup entry and return before approving rehearsal. Existing
  `DirectAuctionWinnerAuthentication` uses the production pilot endpoint; do
  not count it as a multi-seller browser callback. A Sandbox 3DS API route
  existing by itself does not prove actual browser setup, callback, or video tests.

`READY_TO_REHEARSE` only means all structured read-only prerequisites are
present for that exact protected deployment. It is not an attestation that any
payment, video, or inbox test ran. Follow the existing hosted plan, with the
intended Stripe Test workspace and two distinct sellers, when separately authorized.
