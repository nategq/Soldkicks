# SmartScan catalog seeding — photo permission verification

Owner direction (2026-12-26): verify photo permissions cover the intended
use; populate the appearance index only with authorized, verified photos;
connect DropWatch / Library / SmartScan without duplicating records or
overwriting admin-approved information.

## Rules enforced in code

- Seeding stays off unless `SMARTSCAN_CATALOG_SEEDING=enabled`
  (`src/lib/smartscan-seed-policy.mjs`). The admin seed queue is read-only.
- Only admin-uploaded DropWatch photos (`releases.image_path`) are
  candidates. External StockX / RSS / SneakerDB image URLs are excluded.
- **Permission verification step (required before any seed write):** an
  admin must attest, per photo, that (1) the photo shows the exact style
  code, (2) its permission explicitly covers **catalog display** and
  **derived embedding** — DropWatch display approval alone does not — and
  (3) the rights basis (own photo, license, or written permission) and any
  required attribution are recorded. `validateSeedAttestation` rejects
  anything less; the provenance table
  (`supabase/release-candidates/soldkicks-smartscan-seed-provenance.sql`,
  not yet applied) enforces the same rights surfaces in SQL.
- Ambiguity holds: more than one catalog match, or more than one candidate
  photo for an identity, is held for manual review — never guessed.
- No overwriting admin-approved information: approved or locked
  (`verified_by_admin`) catalog records and already-indexed records are
  held. Seeding is insert-only (new identity lands `pending`) or attaches
  to an existing `pending` record; publication still requires the existing
  explicit admin approve step. One catalog record per style code keeps
  DropWatch, Library, and SmartScan joined on the same identity instead of
  duplicating it.
- Every seeded reference records `photo_sha256`, `embedding_model`, and
  `preprocess_version` (`clip-q8-center-v1` for catalog references) in
  provenance, binding the vector to the exact authorized photo bytes.

## Deferred

- The seed **write** action (copy object, compute/store vector, write
  provenance) is not wired yet. It should land only after the provenance
  and catalog-base release candidates are applied to the selected project
  and the first attested batch is reviewed (sandbox rehearsal, then a
  1–3 SKU canary per `docs/smartscan-production-rollout.md`).
