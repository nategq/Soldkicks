# SmartScan identity catalog expansion (Preview)
`node scripts/smartscan-catalog-preview.mjs` lists the hand-verified starting SKUs offline. The ordering is an editorial starting point for popular families, not claims about current sales rankings. Each SKU is backed by its first-party manufacturer product page. No UPC/GTIN is inferred, and no third-party imagery is imported or reused.

Only the dedicated free SoldKicks Sandbox can run the two remote modes:
- `--sandbox-plan` includes eligible new releases already present in the Sandbox DropWatch calendar. It is read-only.
- `--apply` inserts the reviewed manufacturer identity-only shortlist and recent confirmed, published, first-party DropWatch product rows (maximum 150 DropWatch candidates checked per run). Set `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` using the dedicated Sandbox secret. The exact project URL is pinned in the script, redirects are blocked, and conflicting SKUs (including rejected existing records) are never overwritten. No listings, prices, checkout, storage, or production database are touched. Product identity provenance is saved alongside the metadata.

### Visual recognition is a separate job
SKU metadata supports exact printed-style lookup. It does not create visual matches. For each SKU to be visually searchable, catalog admins must verify the exact colorway, select an owned or licensed reference photo, and check the rights attestation. SmartScan computes the reference embedding on the admin's device. Verify the admin row shows a reference photo and the visual reference indicator, then approve. If processing fails, the photo can still display but cannot power visual matches; reselect and upload it again to generate visual data. Do not use stale recognized categories or scraped supplier images.

Buyers, sellers using the public scanner, and guests can confirm or suggest a correction; it never creates a listing. Existing trusted exact confirmations help rank results. Possible matches and edits remain in the existing Saved Candidates Review Queue. Verify each suggested identity independently before approving it, and never silently train on guest camera frames or infer product authenticity from recognition.

### Coverage and next batches
Run `node scripts/smartscan-catalog-preview.mjs --summary` to count curated identities by brand and see how many have first-party U.S. MSRP. As reviewed December 5, 2026, the file contains 41 identities across 10 brands, adding five ASICS styles, two Reebok styles, a PUMA Speedcat OG colorway, and three official Nike/Jordan releases. U.S. price is omitted when only a non-U.S. price or an unverified storefront price is available. PUMA product codes with a color suffix retain that exact official swatch in the citation. No dropship or resale pricing is seeded.

For the actual Sandbox database (not the seed plan), run `node scripts/smartscan-catalog-preview.mjs --sandbox-reference-status` with the dedicated Sandbox variables. This issues read-only aggregate requests: existing total, approved identity, approved photo, CLIP-compatible embedding, and both photo and CLIP-compatible embedding. It reads no photo, guest scans, or listings. A manually reviewed seed may use a Nike SNKRS release slug after its exact on-page SKU has been checked. Automated DropWatch imports require product URLs with an exact SKU (including a validated PUMA swatch); an announcement slug alone is not proof of the SKU. Add new hand-verified launch sources here when the SKU cannot be read from the URL.

### Recent release batch, verified December 5, 2026
Eight more identities bring the curated file to 49 (not a database row count). Release dates describe the market/channel specified by the official source, not global availability. For all eight the seed contains metadata only; the sources do not grant photo reuse or certify possession/authenticity.

| Official launch source | Launch as stated | Exact identity |
| --- | --- | --- |
| [Nike SNKRS US calendar](https://www.nike.com/launch/upcoming) | December 4, 2026 (U.S.) | IR1944-102 Air Max 95 Big Bubble |
| [Nike SNKRS GB calendar](https://www.nike.com/gb/launch/upcoming?cp=76060516106_aff_TnL5HPStwNw) | December 2, 2026 (Great Britain) | IQ0431-300 SB Dunk Low Pro |
| [adidas announcement](https://news.adidas.com/basketball/adidas-basketball-assembles-the-anthony-edwards-3-for-a-countdown-to-marvel-studios--avengers--dooms/s/0bd6138f-a128-4750-8014-4ee18b3a5774) | November 30, 2026 (Ant-Man) and December 4, 2026 (Doctor Doom) | HP4712 and HP4158 Anthony Edwards 3 |
| [Sneaker Politics collaboration](https://sneakerpolitics.com/blogs/editorial/built-from-whats-left) | November 20, 2026 (partner stores), November 21, 2026 (partner online) | 1203B348-020 GEL-KAYANO 12.1 Shell and 1203B346-100 GEL-CUMULUS 16 Pearl |
| [DIME collaboration](https://dimemtl.com/blogs/projects/dime-asics-gel-sd-lyte) | November 21, 2026 (collaboration partner) | 1203B167-001 and 1203B167-020 GEL-SD LYTE |

No U.S. MSRP is set for the GB-only evidence or for the two adidas styles: adidas's launch announcement lists $130 and its U.S. storefront lists $150. Each identity links to the exact manufacturer product page.

### Boot and core-family identities (December 5, 2026)
Nine additional manufacturer identities raise the reviewed seed plan to 58. This is deliberately metadata-only, not a claim that these styles are visually recognized:
- Boots: Timberland wheat **TB110061713** and black nubuck **TB010073001**, Nike Air Max Goadome **865031-009** and ACG Zoom Gaiadome **DD2858-200**, and Vans Sk8-Hi Waterproof Insulated **VN000Y623N1**.
- Core and lookalike sneaker families: Vans Sk8-Hi **VN000D5IB8C**, Jordan 6 White Infrared **CT8529-105**, New Balance 2002R **M2002RBK**, and adidas Superstar II **JI0079**.
- Timberland separately lists legacy wheat **TB010061713** and current wheat **TB110061713**. A redirect or identical color family does not make them interchangeable; the previously stored identity remains untouched. Similarly, standard Sk8-Hi must not be associated to Waterproof Insulated, nor tall Air Max Goadome to Goadome Low Foam.
- Each new style preserves its exact manufacturer source URL. The White Infrared uses its official U.S. SNKRS launch MSRP. No other new style has MSRP seeded from a mutable store price or non-U.S. launch source. The manufacturer's pictures are identification evidence, not permission to download or reuse.

### Thorogood licensed reference

Style 804-4200 is corroborated by the [manufacturer](https://thorogoodusa.com/american-heritage-6-tobacco-safety-toe-moc-toe-maxwear-wedge-804-4200/) and the original photographer. Credit: Thorogood American Heritage 804 4200 work boots, © [Victor Adrian / Best For My Feet](https://bestformyfeet.com/), [original](https://commons.wikimedia.org/wiki/File:Thorogood_american_heritage_804_4200_work_boots.jpg), [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The stored derivative is oriented, cropped, resized and stripped of metadata. The separately licensed three-month follow-up photo is a partial same-pair holdout and was not indexed; its 0.770 similarity was below the promotion threshold. This is not proof of independent-pair or physical camera accuracy.

A flipped, dimmed derivative of the indexed hero produced a real CLIP vector and matched the Sandbox catalog at 0.927 cosine similarity (next distinct style 0.730). This is a transformed same-source positive check, not a physical camera test. The one-time import flag was disabled after verification and normal build no longer runs the importer.
