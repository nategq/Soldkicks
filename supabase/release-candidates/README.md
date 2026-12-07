# SoldKicks storefront-only schema candidate (not applied)
- Exact deployment repository nategq/Soldkicks; app foundation Draft #94 / ebeb43a.
- Production Supabase aloahvgxogdhyflipppr; isolated Sandbox uorfkmptxsgwdkezacyc. Verify exact project in the connector.
- All DDL in a single transaction, short lock and statement timeouts. Requires existing catalog, official inventory, checked trade and live Official reserve, plus private ledger view. Source PR #93 only contributes non-checkout category/variant/group/RPC statements. Library angles, aliases, suggestions and identity projection add empty supporting objects. No broad migration sync, no auth/storage changes, no approvals/backfills of existing catalog or orders, no seed/test rows. The one data operation fills the new listing category column where title/saved sizing support the classification.
- Catalog shows only already approved production rows. Do not copy Sandbox catalog, user records, stock, suggestion/feedback data, or test payments. Only KJ3051 of the live drops currently has a verified matching catalog row; the other two remain searchable on the storefront, not falsely joined to a catalog style.
- Eligibility is fail-closed: no production independent or test offers, no grouped live checkout. Grouped UI can display real current stocked options; paid multi-quantity checkout is not part of this bundle and must not be advertised as live.
- Before SQL: capture read-only metrics and old app deployment ID; confirm existing production checkout functions hash/ACL, migration history, source SHA, expected roles, STRIPE_MODE=test and existing Official settings. Ensure app candidate built and tested; release branch code should fail closed until exact migration verified.
- Rehearsal: disposable PostgreSQL via PGlite with real pgvector/pg_trgm; CI baseline plus local fixtures. Assertions compare old order constraints, payment/refund/stock function definitions + grants, all three listing payloads excluding new fields, stock, identities, test order counts, private grants, category and official-only Library. Existing Official checkout and Buyer Dashboard SQL suites passed.
- Verification: verify-production-readonly.sql and post-checks. Run live non-destructive guest smoke, signed-in Buyer view if authorized credentials available; no production test writes or card charges. Existing checkout preserved by invariants/test, not verified with real charge.
- Rollback: failed SQL automatically rolls back DDL/backfill (re-inventory before retry). After success, web failure calls for disabling storefront flags or reverting to prior ready Vercel deployment; legacy app works with additive schema. Never drop the new tables/columns as an operational rollback once used: they can contain valid preferences/submissions. Preserve existing financial/stock procedures and records. Data restore, destructive DDL or paid service remains separate approval.

### Dormant live direct auction stock and shipping gate

Apply the stock-gate candidate only after its listed dependencies. It replaces
the exposed provider-attempt RPC in place; a caller cannot reach its renamed
unchecked implementation as a service role. Nothing installs this candidate or
exposes the timer to production. The first attempt requires a server-sealed
delivery snapshot belonging to the exact winning bid and consent, an active
room pinned to the exact listing, available independent stock, and no unresolved
legacy checkout or funded bid hold. Existing exact attempts retain the same
stock across a host unpin. The legacy checkout reserves an order before it
creates a Stripe Checkout Session; inserts are serialized on the listing row.
The legacy funded bid similarly reserves a hold before contacting Stripe. An
old provider-backed checkout remains a conflict even if its order is marked
failed, expired, or cancelled; reconcile provider state before enabling an
affected item. Unrelated listings without a canonical reservation, including
Official Drops, retain ordinary writes. No automatic unlock/relist is included:
captured, unresolved, and signed zero-capture outcomes all retain the fence
until dedicated terminal/relist logic is reviewed.

Before any deployment, review lock acquisition order in all existing
order/listing writers (especially UPDATE flows taking the order row before the
item row), demonstrate contention and deadlock retries on representative
PostgreSQL, verify all charge-capable legacy paths and moderation ordering, and
connect an approved server-owned shipping source. Fixtures are not hosted
payment or production concurrency evidence.
