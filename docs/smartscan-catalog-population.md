# SmartScan catalog population readiness

Goal: customers never manually enter SKU/style — the camera identifies
footwear against a verified catalog with authorized reference photos.
Identification only; never authenticity.

## Seed queue contents (from existing verified records)
Read-only queue exists in Admin → Catalog (behind
`SMARTSCAN_CATALOG_SEEDING=enabled`, default off). Readiness logic:
`seedQueueReadiness` in `src/lib/smartscan-camera-first.mjs` — ready only
when identity verified, exact style code present, admin-attested photo,
and rights include both `catalog_display` and `derived_embedding`.
External StockX/RSS/SneakerDB photos excluded; ambiguous held;
approved/locked/already-indexed never overwritten. DropWatch display
rights are NOT assumed to cover embedding use (owner confirmation
pending) — seeding stays admin-attested only.

## Attested-photo intake flow
1. Admin uploads exact-SKU photo they own or are licensed to use.
2. Attestation: exact style code shown, rights basis + attribution,
   catalog_display + derived_embedding surfaces confirmed.
3. Identity stays pending until explicit admin approval/locking.
4. Vector computed (CLIP 512-dim), photo_sha256 + embedding_model +
   preprocess_version recorded (seed-provenance RC).

## Exact steps once backup/SQL sequence completes
1. Encrypted backup + isolated restore verified.
2. Read-only prod audit (confirm catalog/photo/vector baseline).
3. Apply RCs flags-off: catalog base, seed provenance, footwear
   taxonomy; expand `scanCatalogFields` after taxonomy lands.
4. Seed canary 1–3 SKUs (admin-attested), verify appearance match +
   abstention on non-matching footwear.
5. Batch manifest seeding; monitor confidence calibration before any
   threshold change.
6. Enable seeding gate; keep Gemini gated under $0.

## Honest limits
Prod appearance index was empty at 2026-12-05 baseline (0 photos /
0 vectors): visual matching abstains until seeding lands. Barcode,
box-label, and search identification work today. Real-device QA
(iPhone Safari, Android Chrome: camera permission, barcode, label OCR,
upload, side-by-side, multi-angle, listing prefill) remains a release
gate per `docs/smartscan-iphone-qa.md`.
