# SmartScan seed canary — validation checklist

A seed canary is the first, smallest appearance-index seeding batch:
**1–3 SKUs, rights-confirmed photos only, reviewed before any write, with
a written rollback note.** This document and
`validateSeedCanaryManifest` (`src/lib/smartscan-seed-policy.mjs`) are
validation tooling only. Nothing here seeds a photo, opens a gate, or
spends money. Seeding stays off unless `SMARTSCAN_CATALOG_SEEDING=enabled`
is set by the owner after the provenance/catalog release candidates are
applied and the batch is reviewed (see
`docs/smartscan-seeding-permissions.md` and
`docs/smartscan-production-rollout.md`).

SmartScan identifies the model. It never verifies authenticity, and a
canary manifest must not carry an authenticity claim.

## Manifest shape

```json
{
  "reviewerId": "<admin user id>",
  "rollbackNote": "Delete the seeded pending rows and provenance for these style codes; no approved record was overwritten.",
  "items": [
    {
      "brand": "Nike",
      "styleCode": "DD1391-100",
      "photoPath": "catalog/<admin-uploaded-photo>.webp",
      "exactSkuVerified": true,
      "rightsSurfaces": ["catalog_display", "derived_embedding"],
      "rightsBasis": "Own photo / license / written permission — recorded per photo",
      "attribution": null
    }
  ]
}
```

## Checklist (all required before any seed write is attempted)

- [ ] 1–3 items; no duplicate style codes (separator variants of the same
      code count as duplicates and are held) and no duplicate photo paths.
- [ ] Each photo is admin-uploaded (`catalog/…` or `releases/…` storage
      path). External StockX/RSS/SneakerDB URLs are excluded outright.
- [ ] Exact-SKU attestation per photo: a reviewer verified the photo shows
      the exact style code, not a similar colorway.
- [ ] Rights surfaces explicitly include both `catalog_display` and
      `derived_embedding`. DropWatch display approval alone is not enough.
- [ ] Rights basis recorded per photo (own photo, license, or written
      permission), plus attribution text when the source requires credit.
- [ ] A reviewing admin is named (`reviewerId` per item or on the manifest).
- [ ] Rollback note written before seeding: how the seeded pending rows,
      vectors, and provenance are removed, and confirmation that no
      admin-approved or locked record is overwritten.
- [ ] `validateSeedCanaryManifest(manifest)` returns
      `{valid: true, errors: [], held: []}`. Any error or held item stops
      the canary; held duplicates go to manual review, never a guess.
- [ ] Sandbox rehearsal first, then the canary; seeded identities stay
      `pending` until the existing explicit admin approve step.
- [ ] After approval, verify on `/scan`: exact style-code variants
      (e.g. `DD1391_100`, `DD1391100`) and a visual scan return the canary
      identity with the right match reason, and gates remain as the owner
      left them.

## Non-goals

- No seeding, gate opening, or photo copying is performed by this
  validation step.
- No AI-generated or rights-unconfirmed product photos, ever.
- No authenticity claims in copy, manifests, or match reasons.
