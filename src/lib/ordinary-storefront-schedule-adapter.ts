import 'server-only';
import type {ListingCreationPhotoReader} from './listing-creation';
import {listingCreationInput, projectListingCreation, validateListingCreation} from './listing-creation';
import {ordinaryAuctionSandboxTargetEnabled} from './ordinary-auction-preflight';
import {ordinaryAccountId, ordinaryTermsVersion} from './ordinary-buy-now-onboarding';

const sandboxRef = 'uorfkmptxsgwdkezacyc';
const sandboxPlatform = 'acct_1UhOA1LgC2aFSiLC';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

type RehearsalItem = Pick<Awaited<ReturnType<typeof projectListingCreation>>['values'],
  'brand'|'model_name'|'style_code_sku'|'size_system'|'us_size'|'footwear_sizing'|'main_color'
  |'condition'|'box_status'|'price_cents'|'description'|'retail_price_cents'|'photo_urls'> &
  Readonly<{authenticity_attested: true}>;
type RehearsalWrite = Readonly<{
  p_item: RehearsalItem; p_starts_at: string; p_duration_seconds: number;
}>;
type TrustedSession = Readonly<{
  // Read from the server-side verified session/target, never body or headers.
  actor: Readonly<{id: string; email_confirmed_at: string | null; is_anonymous: boolean}>;
  target: Readonly<{databaseRef: string; origin: string; stripeMode: string; protectedPreview: boolean}>;
  seller: Readonly<{user_id: string; stripe_account_id: string|null; terms_version: string; livemode: boolean; ready: boolean}>;
  writerSubjectId: string;
  // Read-only adapter to the same Sandbox sneaker-photos bucket.
  photoReader: ListingCreationPhotoReader;
  // Only the named private writer, with the exact verified subject attached
  // as auth.uid in the isolated writer context. No generic query/write port.
  insertScheduled: (params: RehearsalWrite) => Promise<unknown>;
}>;
type Port = Readonly<{getVerifiedSession: () => Promise<TrustedSession | null>}>;

function isBoundSession(session: TrustedSession, origin: string, nowMs: number) {
  const {actor, target, seller, writerSubjectId} = session;
  const confirmed = Date.parse(actor.email_confirmed_at ?? '');
  return target.databaseRef === sandboxRef && target.origin === origin
    && target.stripeMode === 'test' && target.protectedPreview === true
    && typeof actor.id === 'string' && uuid.test(actor.id)
    && actor.is_anonymous === false && Number.isFinite(confirmed) && confirmed <= nowMs
    && writerSubjectId === actor.id && seller.user_id === actor.id
    && seller.ready === true && seller.livemode === false && seller.terms_version === ordinaryTermsVersion
    && typeof seller.stripe_account_id === 'string' && ordinaryAccountId.test(seller.stripe_account_id)
    && seller.stripe_account_id !== sandboxPlatform;
}

// Dormant server adapter: the real mount must supply the verified signed
// session, verified Sandbox Storage bucket, and authoritative bound writer.
// It shares the original form validator and projection; no active route imports
// it. It does not authenticate via an Origin header, grant privileges, configure
// a database client, call Stripe, or import any active listing route.
export async function stageOrdinaryScheduledStorefrontListing(
  env: NodeJS.ProcessEnv, request: Readonly<{method: string; origin: string|null; raw: unknown}>,
  port: Port, nowMs = Date.now(),
) {
  if (!ordinaryAuctionSandboxTargetEnabled(env) || request.method !== 'POST'
    || !Number.isSafeInteger(nowMs) || nowMs <= 0) return null;
  const origin = 'https://' + env.VERCEL_URL;
  if (request.origin !== origin) return null;

  const session = await port.getVerifiedSession();
  if (!session || !isBoundSession(session, origin, nowMs)) return null;
  const parsed = listingCreationInput.safeParse(request.raw);
  if (!parsed.success) return null;
  const input = parsed.data;
  if (input.listing_type !== 'timed_auction' || !input.publish_at || input.ordinary
    || input.pilot_inventory || input.dropship || input.variants) return null;

  let canonical: Awaited<ReturnType<typeof projectListingCreation>>;
  let duration: number|undefined;
  try {
    const checked = validateListingCreation(input, session.actor.id, () => false);
    duration = checked.duration;
    canonical = await projectListingCreation(checked, session.actor.id, session.photoReader, undefined, nowMs);
  } catch {
    return null;
  }
  if (duration === undefined || !canonical.bidWindow) return null;
  const {values,bidWindow} = canonical;
  const prefix = 'https://' + sandboxRef + '.supabase.co/storage/v1/object/public/sneaker-photos/' + session.actor.id + '/';
  if (values.seller_id !== session.actor.id
    || values.photo_urls.some(url => !url.startsWith(prefix) || !/^[A-Za-z0-9_-]+[.](jpg|png|webp)$/.test(url.slice(prefix.length))))
    return null;

  const id = await session.insertScheduled({
    p_item: {
      brand:values.brand,model_name:values.model_name,style_code_sku:values.style_code_sku,
      size_system:values.size_system,us_size:values.us_size,footwear_sizing:values.footwear_sizing,
      main_color:values.main_color,condition:values.condition,box_status:values.box_status,
      price_cents:values.price_cents,description:values.description,retail_price_cents:values.retail_price_cents,
      photo_urls:values.photo_urls,authenticity_attested:true,
    },
    p_starts_at: bidWindow.startsAt, p_duration_seconds: duration,
  });
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Ordinary storefront rehearsal listing was not saved');
  // Candidate SQL suppresses notifications; no notification setting is sent.
  return {id,scheduled:true,state:'sandbox_rehearsal' as const};
}
