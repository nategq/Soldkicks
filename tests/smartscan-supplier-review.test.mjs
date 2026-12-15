import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { stageSupplierReview } from '../scripts/smartscan-supplier-review.mjs';

const snapshot = { format: 'soldkicks-catalog-snapshot-v1', records: [
  { style_code: 'CT8529-108', gtins: [] },
  { style_code: 'KJ3051', gtins: ['198328687260'] },
] };
const header = 'category,brand,sku,size,upc,photos,cost\n';
const valid = 'sneakers,adidas,KI6822,US 10.5,,https://private.test/?key=secret,49\n';

test('stages a metadata-only candidate; no supplier asset URL, costs, or import authority', () => {
  const result = stageSupplierReview(header + valid, snapshot);
  assert.equal(result.mode, 'review_only_no_writes');
  assert.deepEqual(result.candidates, [
    { row: 1, brand: 'adidas', sku: 'KI6822', size: 'US 10.5', gtin: null, reasons: [], disposition: 'needs_independent_review' },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /https|secret|cost/);
});

test('holds exact and near SKU conflicts and existing GTINs, and marks both GTIN collision rows', () => {
  const result = stageSupplierReview(header +
    'sneakers,Jordan,CT8529-108,US 10.5,,,\n' +
    'sneakers,Jordan,CT8529108,US 10.5,,,\n' +
    'sneakers,adidas,KI6822,US 10.5,198328687260,,\n' +
    'sneakers,adidas,KJ3051,US 10.5,00198328687260,,\n', snapshot);
  const [exact, near, barcode1, barcode2] = result.candidates;
  assert.ok(exact.reasons.includes('existing_style_do_not_replace'));
  assert.ok(near.reasons.includes('possible_style_collision'));
  for (const candidate of [barcode1, barcode2]) {
    assert.equal(candidate.gtin, '00198328687260');
    assert.ok(candidate.reasons.includes('existing_barcode_do_not_reassign'));
    assert.ok(candidate.reasons.includes('conflicting_supplier_barcode'));
  }
  assert.ok(result.candidates.every(candidate => candidate.disposition === 'hold_conflict_or_existing'));
});

test('rejects malformed data and skips invalid labels, ambiguous codes and out-of-scope goods', () => {
  assert.throws(() => stageSupplierReview(header + valid, {}), /snapshot/);
  assert.throws(() => stageSupplierReview(header + 'sneakers,adidas','soldkicks'), /snapshot/);
  assert.throws(() => stageSupplierReview(header + 'sneakers,adidas', snapshot), /column count/);
  const result = stageSupplierReview(header +
    'streetwear,adidas,KI6822,US 10.5,,,\n' +
    'sneakers,adidas,KI6822,M 10.5,,,\n' +
    'sneakers,adidas,KI6822,US 10.5,198328687261,,\n', snapshot);
  assert.deepEqual(result.skipped.map(row => row.reason), ['not_sneakers', 'invalid_identity', 'invalid_or_disagreeing_gtin']);
  assert.deepEqual(result.candidates, []);
});

test('CLI creates only a stdout manifest; malformed snapshot fails closed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'soldkicks-supplier-'));
  const csv = join(dir, 'supplier.csv');
  const catalog = join(dir, 'catalog.json');
  const command = new URL('../scripts/smartscan-supplier-review.mjs', import.meta.url);
  try {
    writeFileSync(csv, header + valid);
    writeFileSync(catalog, JSON.stringify(snapshot));
    const good = spawnSync(process.execPath, [command.pathname, csv, catalog], { encoding: 'utf8' });
    assert.equal(good.status, 0, good.stderr);
    assert.equal(JSON.parse(good.stdout).candidates[0].sku, 'KI6822');
    writeFileSync(catalog, '{sensitive-invalid-data');
    const bad = spawnSync(process.execPath, [command.pathname, csv, catalog], { encoding: 'utf8' });
    assert.equal(bad.status, 1);
    assert.equal(bad.stdout, '');
    assert.doesNotMatch(bad.stderr, /sensitive/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
