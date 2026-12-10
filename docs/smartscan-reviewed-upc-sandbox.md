# SmartScan reviewed UPC mapping: isolated QA
This change adds a manual catalog review action only in an isolated Vercel
Preview linked to the SoldKicks Sandbox project (`uorfkmptxsgwdkezacyc`). It
does not enable paid AI, change payments, create listings, or add a barcode
to any existing style. The additive SQL is under `supabase/sandbox-migrations`
and must not be included in a production migration run.

## Two prepared targets
- Jordan Air Jordan 6 Retro “Oreo”: `CT8529-108`
- adidas Spiritain 2000: `KI6822`

Keep box-label photos private. Compare the printed style, size and UPC on
the same verified label, or independently verify them together in an authorized
variant feed. Never infer a UPC from a product family or size. A checksum alone
is not evidence. Do not use generated labels, inferred photos, or invented
reference codes.

On the protected, Sandbox-linked Preview, review the exact approved row in
**Admin → Catalog** and expand **Map verified box UPC**. Type the complete
UPC-A/EAN-13, including leading zeros, and the printed size with its size
system (e.g. `US Men 10.5`). Check the evidence attestation and submit. The
server refuses unapproved/stale rows, invalid check digits and conflicting
mappings, including zero-padded equivalents. A repeated valid submission is a
no-op. Only the new barcode and a private review record are inserted; existing
catalog facts, images, vectors, inventory and listings do not change. Reviews
carry the signed-in operator and size, not a label photo. The public exact
lookup identifies the style; it does not infer variants from an image.

In a disposable database, apply the base catalog schema plus required fixture
setup and the Sandbox migration, then run
`tests/smartscan-reviewed-upc.fixture.sql`. It uses synthetic codes and rolls
back. For a hosted Sandbox test, first verify the protected Preview project and
confirmed admin session; never try a synthetic barcode against Production.
Production adoption is a separate release and evidence review.
