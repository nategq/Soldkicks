# Footwear Library inventory read model

The additive Sandbox migration reads the existing SmartScan catalog, not a second recognition catalog.
Review status is the publishing boundary. An optional administrator-reviewed taxonomy overlay supplies
category and search aliases. No upload, feedback or inventory is created when a visitor searches.
Products without a trusted footwear-type label are shown as unknown; a model explicitly named a boot can
be shown as a boot before other categories are reviewed. UPC matching uses the existing SmartScan mapping.
Verified duplicate aliases collapse into the canonical identity. A listing automatically joins by exact
case-insensitive brand and style code, and only if the lookup yields one canonical approved identity.

The projection reads eligible inventory instead of mirroring it. Official stock uses
`official_inventory.available_units` (reservations already debited; no double subtraction).
Independent legacy stock has one pair per live listing; a pending checkout hides that pair until
its status changes. Auction-only listings, externally managed or future checkout variants (unless
their exact mode supports them), unauthorized suppliers, moderation/suppression, and unavailable checkout
modes do not contribute. It does not guess whether separately posted Buy Now listings describe the same
physical unit: the marketplace should keep a physical unit in only one authoritative Buy Now row.
The library excludes auction/live listing rows even if those reference the same catalog style.
Sales, cancellations, restocks and moderation are reflected on the next uncached request.

Mode is a server-only policy: `none` (default), `official` (eligible Official legacy live),
`sandbox-official` (Official controlled test mode), `sandbox-independent` (eligible independent legacy test),
or `sandbox` (both explicitly enabled). The server must verify exact Sandbox project URL and application
checkout switches before selecting a Sandbox mode. Do not pass query/user input as mode. Preview always
labels synthetic offers; production never uses a Sandbox mode. This migration does not change checkout.
Public pages receive approved server projections only. The service-role callable inventory audit returns
only counts; each public detail offer exposes listing identity, publicly visible seller names, size,
condition, asking price, and available units, not supplier or payment fields. Detail response limits
display rows to 250 while the total includes all eligible rows. Adding cursor-based detail offer
paging is appropriate when a style reaches that many eligible listings.

Acceptance: run the provided read-only SQL and compare same-product store offers, sitemap, and checkout
states against independent reviewed fixtures, using test-only checkout if separately enabled and safely
scoped. Do not open payment modes to test the public page. This draft has not been executed.
SQL adds one restricted metadata table, one restricted view, six restricted read functions, pg_trgm
(if absent), and indexes. No existing catalog, listing, order, object, embedding or feedback row is
rewritten. Before approved apply, take an aggregate snapshot of existing tables and retain exact Git
and manifest. Rollback first disables the route/build flag, leaving today's tables/indexes dormant;
do not automatically remove any objects or restore an unrelated database snapshot.

## Preview rehearsal and rollback

This feature is enabled only on a Vercel Preview connected to the isolated SoldKicks Sandbox. Set
`FOOTWEAR_LIBRARY_PREVIEW_DISABLED=true` for its branch and redeploy Preview, or revert the code
commit, if either inventory or search regresses. Do not drop the new read-only functions or tables;
leave vetted seed rows and user submissions intact. Existing scanner and checkout behavior is not
coupled to the feature switch. The rollout does not enable SEO indexing on Preview.

Before a separately approved production release, take a scoped schema and row snapshot of the existing
catalog, barcode and approved-angle tables, listing and stock counters by SKU, and review data. Compare
object path and checksum manifests for all approved catalog photos; keep the snapshot private. Rehearse
against the Sandbox and validate exact production project, reference-photo rights, reservation handling,
read-only privileges, and pricing disclosures before making any production change. Do not import
synthetic test accounts or feedback, Sandbox listings, test keys, or legacy retention-job history.
The sandbox editorial data is metadata only; no manufacturer imagery is implicitly licensed.

The independent library suggestion queue is append-only for public requests, rate-limited, and
distinct from both catalog identities and camera evidence. Staff mark suggestions reviewed without
publishing or editing a catalog row. Use the existing trusted-source catalog editor separately to
approve a new identity and any reference. Suggesting a model does not create inventory or visual votes.

The Sandbox fixture scripts validate the live database functions with rolled-back synthetic rows.
They exercise two listing owners contributing 3+2 units to the same approved style, an excluded
auction, brand totals, format/condition filters, simulated hold/release, price edits, sellout,
disabling an offer, and out-of-stock still searchable. There is no external Stripe payment/order.
Separate suggestion QA checks idempotency and unchanged catalog, listings and camera vote counts.
The staff-only candidate queue shows unmatched listing identities without company costs or account data.
