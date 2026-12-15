// Offline evidence inventory. These are repository candidates, not deployed catalog counts.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { planCatalog } from './smartscan-catalog-preview.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root));
const json = async (path) => JSON.parse(await read(path));
const nikePhotoCreditsPath = 'public/catalog/references/CREDITS.txt';
const thorogoodSku = '804-4200';

export async function catalogCoverage() {
  const seeds = await json('data/smartscan/trusted-sku-seeds.json');
  const photos = await json('data/footwear-library/reference-photos-20261205.json');
  const credits = await read(nikePhotoCreditsPath);
  const identities = planCatalog(seeds);
  if (identities.length !== seeds.length) throw new Error('Unverified or duplicate curated identity.');
  const rows = new Map(identities.map(row => [row.style_code, {
    style_code: row.style_code, brand: row.brand, model: row.model, colorway: row.colorway,
    us_msrp_cents: row.retail_price_cents,
    manufacturer_source: row.description.slice('Product identity: '.length),
    size_barcode_evidence: [], reference_photos: [],
  }]));
  for (const photo of photos) {
    // Family-only photos do not substantiate exact colorway/size identification.
    if (!/^(?:Nike|Jordan)$/.test(photo.brand)) continue;
    const row = rows.get(photo.sku);
    const path = 'public/catalog/references/ref-'+photo.sku+'.jpg';
    if (!row || photo.metadata_url !== row.manufacturer_source || photo.barcode !== null ||
        photo.prepared_file !== photo.sku+'.jpg' || photo.license !== 'CC BY-SA 4.0' ||
        photo.license_url !== 'https://creativecommons.org/licenses/by-sa/4.0/' ||
        !photo.credit || !photo.modification ||
        !credits.includes(photo.source_url) || !credits.includes(photo.license_url)) {
      throw new Error('Unverified exact-reference provenance for '+photo.sku);
    }
    const asset = await read(path);
    if (asset.length !== photo.prepared_bytes || createHash('sha256').update(asset).digest('hex') !== photo.prepared_sha256) {
      throw new Error('Reference asset does not match reviewed bytes for '+photo.sku);
    }
    row.reference_photos.push({
      path, sha256: photo.prepared_sha256, attribution: photo.credit, source: photo.source_url,
      license: photo.license, license_url: photo.license_url, modifications: photo.modification,
      credits_path: nikePhotoCreditsPath, stored_vector_verified: false,
    });
  }
  const thorogoodPath = 'data/smartscan/references/THOROGOOD-804-4200-0-shoe.jpg';
  const fixture = await json('data/smartscan/references/thorogood-804-4200.json');
  if (createHash('sha256').update(await read(thorogoodPath)).digest('hex') !== fixture.sha256 ||
      !Array.isArray(fixture.embedding) || fixture.embedding.length !== 512 ||
      !fixture.embedding.every(Number.isFinite)) throw new Error('Thorogood reference fixture mismatch.');
  rows.get(thorogoodSku).reference_photos.push({
    path: thorogoodPath, sha256: fixture.sha256, attribution: 'Victor Adrian / Best For My Feet',
    source: 'https://commons.wikimedia.org/wiki/File:Thorogood_american_heritage_804_4200_work_boots.jpg',
    license: 'CC BY 3.0', license_url: 'https://creativecommons.org/licenses/by/3.0/',
    modifications: 'Oriented, cropped, resized and stripped metadata.',
    credits_path: 'docs/smartscan-catalog-preview.md', stored_vector_verified: true,
  });
  return {
    scope: 'repository candidates only; not deployed or indexed counts',
    identities: rows.size,
    with_exact_reference: Array.from(rows.values()).filter(x => x.reference_photos.length > 0).length,
    with_size_barcode_evidence: Array.from(rows.values()).filter(x => x.size_barcode_evidence.length > 0).length,
    styles: Array.from(rows.values()),
  };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { console.log(JSON.stringify(await catalogCoverage(), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
