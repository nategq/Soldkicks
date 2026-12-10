# Stage supplier footwear for SmartScan review

Use the existing Supplier Hub CSV format (minimum columns: category, brand, sku, size). Optional `upc` or `gtin` columns accept digits only (keep leading zeros in the export). The tool runs with Node 22 or later from the SoldKicks repository after dependencies are installed.

1. Export **only** current catalog style codes and existing GTIN mappings to a local JSON file with this shape. Include pending/rejected identities and all barcode assignments so conflicts are visible. Use an authorized read-only catalog operator; do not save customer data, service credentials or a listing export in this file.

   ```json
   {"format":"soldkicks-catalog-snapshot-v1","records":[{"style_code":"KJ3051","gtins":["198328687260"]},{"style_code":"CT8529-108","gtins":[]}]}
   ```

   This two-row example illustrates the format; it is not a current catalog export.

2. Prepare the private candidate queue (JSON) using an approved supplier's local sample/export:

   ```sh
   node scripts/smartscan-supplier-review.mjs supplier.csv catalog-snapshot.json > candidates-for-review.json
   ```

   Keep the manifest private. The script reads two bounded local files, emits only review metadata, does not fetch photos or connect to any API, and cannot write the catalog, create listings, or activate payments. It drops price, stock and photo URLs. Existing SKU/barcode mappings and possible collisions are tagged **hold**, never treated as new identities. A valid GS1 check digit only tests the number's format, not its assignment.

3. Before approving anything, independently compare the exact style/model against a manufacturer source. Confirm brand-assigned GTIN and exact size using the box label or brand-authorized variant data (size system, size value, audience and width where applicable). Obtain explicit rights to display a photograph and index it for matching. Do not infer a barcode from a model or copy images from an unreviewed feed. Re-check the current catalog immediately before approval because the export can become stale. If an existing/near match is suggested, review the existing row instead of staging a duplicate.

4. In the isolated Sandbox first, stage a genuinely new identity in **Admin → Catalog → Stage a verified SKU for review**. For an existing style, use its existing row and preserve identity, code mappings and reference assets. Use only an approved reference to generate a browser-local visual index. Check exact style, UPC and visual outcomes through the public scanner before any separate Production approval. No Gemini or live supplier order is needed.

For future automated feeds, invoke this as an offline review-preparation step on each authorized export. Review output stays separate from both the SmartScan reference catalog and storefront inventory. There is no auto-approval or hosted ingestion here.
