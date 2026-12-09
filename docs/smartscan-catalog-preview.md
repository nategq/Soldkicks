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

### Exact-match starter coverage (December 9, 2026)

Run `node scripts/smartscan-catalog-coverage.mjs` for machine-readable evidence and gaps for each curated style. This is a local, network-free command, not a database inventory or a claim of recognition coverage. It checks byte hashes, attribution and license evidence for the four existing CC BY-SA sneaker assets and the separate CC BY Thorogood asset. Family-only images (Birkenstock, Dr. Martens, Red Wing and Hunter) are deliberately excluded as exact visual evidence. Only the Thorogood fixture has a separately checked in compatible reference vector; no new visual indexing or upload is performed.

The identity-only seed plan now includes 72 styles. This pass added four manufacturer-corroborated identities:
- [Nike DD1391-101](https://www.nike.com/launch/t/dunk-low-varsity-green2), Dunk Low Retro Varsity Green (U.S. launch retail $115).
- [Nike DX2454-106](https://www.nike.com/sg/launch/t/air-jordan-2-chicago), Air Jordan 2 Retro Chicago. No U.S. price inferred.
- [Nike DC1788-029](https://www.nike.com/vn/launch/t/air-jordan-1-retro-hi-tokyo), Air Jordan 1 Retro High OG CO.JP Tokyo. No U.S. price inferred.
- [adidas IH5564](https://news.adidas.com/adizero-range/adidas-launches-adizero-adios-pro-evo-1---the-future-of-racing.-at-its-lightest-/s/92fc11e6-105a-4c84-a196-81eca4044ad9), Adizero Adios Pro Evo 1. The dated first-party announcement links directly to IH5564; the old U.S. product page no longer provides the evidence. The exception matches this exact URL, brand and style for the curated seed only. It does not add an automated supplier or DropWatch source.

There are zero independently verified size-specific UPCs in this repository inventory. A visually similar shoe or a valid check digit is not proof of a size/GTIN relationship. For each additional reference, record a manufacturer/supplier-authorized feed or independently reviewed physical box label showing the exact style, size system/value and barcode together, plus image rights and attribution if an image will be reused. Keep the serial/label photo private unless consent and licensing explicitly permit sharing. For more visual coverage, capture rights-cleared angles of the approved colorway, keep an independent pair/device as a holdout and measure acceptance and abstention on hard lookalikes before promoting new references. Run the dedicated Sandbox importer dry-run first; never infer deployment state from this file or import unlicensed manufacturer photography.

### Timberland exact-style backfill (December 9, 2026)

[Timberland’s historical marketing toolkit](https://www.timberland.com.cn/wp-content/uploads/2016/12/TBL_Digital-Marketing-Toolkit_Holiday.pdf#page=18) confirms **10061** as the original wheat Premium 6-inch Boot family shorthand. [Timberland’s original men’s product page](https://www.timberland.com/en-us/p/men/footwear-10039/mens-timberland-premium-6-inch-waterproof-boots-TB010061713) gives the full **TB010061713** product code and Wheat Nubuck. The [newer men’s wheat style](https://www.timberland.com/en-us/p/men/footwear-10039/mens-timberland-premium-6-inch-waterproof-boot-TB110061713) is separately listed as **TB110061713**. Do not treat the historical shorthand as a GTIN or collapse the original and newer codes, sizes, widths or constructions. A cropped label with only “10061” is family evidence, not proof of a complete variant.

Nine additional first-party full-style identities now seed the current/legacy Women’s, Junior, Youth, and Toddler wheat pairs and men’s current black. Each exact Timberland URL is in the seed manifest. This brings the offline plan to **81 identities**. After the identity-only insert and a guarded fill of the blank legacy colorway, dedicated SoldKicks Sandbox readback on December 9 showed **15 approved Timberland styles, zero indexed photos or embeddings, and zero mapped barcodes** for Timberland. No manufacturer assets were reused.

Next useful evidence: authorized supplier data or a separately reviewed box label showing the exact full style, size system/value and width alongside the GTIN. Apply a check digit and cross-check with brand/GS1 evidence before publishing. Store only a rights-cleared, correctly identified boot image and its attribution; obtain explicit permission for display and matching/indexing, rather than assuming a public official product photo is reusable.
