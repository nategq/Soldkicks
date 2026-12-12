import 'server-only';
import {z} from 'zod';
import {listingDetails} from './listing-input';
import {listingPhotoCount} from './listing-photos';
import {sizeRanges} from './market';
import {ordinaryAuctionPreflightEnabled} from './ordinary-auction-preflight';
import {ordinaryAccountId, ordinaryTermsVersion} from './ordinary-buy-now-onboarding';
import {maxStorefrontBidSeconds, minStorefrontBidSeconds, storefrontBidWindow} from './storefront-bid-window';

const sandboxRef = 'uorfkmptxsgwdkezacyc';
const sandboxPlatform = 'acct_1UhOA1LgC2aFSiLC';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

// Recheck the *validated normalized result* of canonical listing form
// validation, not a second parser for raw HTTP form input. The protected
// mounting will first need to share the existing pre-INSERT form validation
// (including existing photo verification and account restrictions).
const scheduledValues = listingDetails.extend({
  listing_type: z.literal('timed_auction'),
  seller_id: z.uuid(),
  status: z.literal('active'),
  buy_now_cents: z.null(),
  model_name: z.string().trim().min(1).max(100),
  style_code_sku: z.string().trim().regex(/^(?:[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63})?$/),
  retail_price_cents: z.number().int().min(0).max(1_000_000).nullable(),
  photo_urls: z.array(z.url()).min(listingPhotoCount.min).max(listingPhotoCount.max),
  storefront_starts_at: z.iso.datetime(),
  ends_at: z.iso.datetime(),
  storefront_duration_seconds: z.number().int().min(minStorefrontBidSeconds).max(maxStorefrontBidSeconds),
  storefront_drop_notify_requested: z.literal(true),
}).strict();

type RehearsalItem = Pick<z.output<typeof scheduledValues>,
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
  // Only the named private writer, with the exact verified subject attached
  // as auth.uid in the isolated writer context. No generic query/write port.
  insertScheduled: (params: RehearsalWrite) => Promise<unknown>;
}>;
type Port = Readonly<{
  getVerifiedSession: () => Promise<TrustedSession | null>;
  validateCanonicalForm: (raw: unknown, sellerId: string, nowMs: number) => Promise<Readonly<{
    // The current route distinguishes the supplier, size-inventory and pilot
    // writers before emitting its ordinary in-hand merchandise projection.
    lane: 'in_hand' | 'supplier' | 'variants' | 'pilot';
    requestedPublishAt: string | null;
    authenticityAttested: boolean;
    values: unknown;
  }> | null>;
}>;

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
// session, authoritative bound writer, and shared normalizing form pipeline.
// It does not authenticate via an Origin header, grant privileges, configure
// a database client, call Stripe, or import any active listing route.
export async function stageOrdinaryScheduledStorefrontListing(
  env: NodeJS.ProcessEnv, request: Readonly<{method: string; origin: string|null; raw: unknown}>,
  port: Port, nowMs = Date.now(),
) {
  if (!ordinaryAuctionPreflightEnabled(env) || request.method !== 'POST'
    || !Number.isSafeInteger(nowMs) || nowMs <= 0) return null;
  const origin = 'https://' + env.VERCEL_URL;
  if (request.origin !== origin) return null;

  const session = await port.getVerifiedSession();
  if (!session || !isBoundSession(session, origin, nowMs)) return null;
  const normalized = await port.validateCanonicalForm(request.raw, session.actor.id, nowMs);
  if (!normalized || normalized.lane !== 'in_hand' || normalized.authenticityAttested !== true
    || !normalized.requestedPublishAt) return null;
  const parsed = scheduledValues.safeParse(normalized.values);
  if (!parsed.success) return null;
  const values = parsed.data;
  const {min,max} = sizeRanges[values.size_system];
  const prefix = 'https://' + sandboxRef + '.supabase.co/storage/v1/object/public/sneaker-photos/' + session.actor.id + '/';
  if (values.seller_id !== session.actor.id || !values.main_color || values.condition === 'Not specified'
    || values.us_size < min || values.us_size > max || !Number.isInteger(values.us_size * 2)
    || new Set(values.photo_urls).size !== values.photo_urls.length
    || values.photo_urls.some(url => !url.startsWith(prefix) || !/^[A-Za-z0-9_-]+[.](jpg|png|webp)$/.test(url.slice(prefix.length))))
    return null;

  let window: ReturnType<typeof storefrontBidWindow>;
  try {
    window = storefrontBidWindow(values.storefront_duration_seconds, normalized.requestedPublishAt, nowMs);
  } catch {
    return null;
  }
  if (window.startsAt !== values.storefront_starts_at || window.endsAt !== values.ends_at) return null;

  const id = await session.insertScheduled({
    p_item: {
      brand:values.brand,model_name:values.model_name,style_code_sku:values.style_code_sku,
      size_system:values.size_system,us_size:values.us_size,footwear_sizing:values.footwear_sizing,
      main_color:values.main_color,condition:values.condition,box_status:values.box_status,
      price_cents:values.price_cents,description:values.description,retail_price_cents:values.retail_price_cents,
      photo_urls:values.photo_urls,authenticity_attested:true,
    },
    p_starts_at: window.startsAt, p_duration_seconds: values.storefront_duration_seconds,
  });
  if (typeof id !== 'string' || !uuid.test(id)) throw new Error('Ordinary storefront rehearsal listing was not saved');
  // Candidate SQL suppresses notifications; no notification setting is sent.
  return {id,scheduled:true,state:'sandbox_rehearsal' as const};
}
