import assert from 'node:assert/strict';
import test from 'node:test';
import { preflightOfficialSupplierCSV } from '../scripts/official-supplier-preflight.mjs';

const header = 'source_id,title,category,brand,sku,size,photos,cost,retail,shipping,shipping_min_days,shipping_max_days,stock,sourcing_fees,sourcing_tax,market_segment,size_scale';
const variant = (id, sku, size = 'US 9.5', stock = '2', fee = '5', segment = 'men') =>
  [id, 'Synthetic Test Sneaker', 'sneakers', 'Test Brand', sku, size, 'https://images.acme.com/thumbnail.png',
    '70', '160', '10', '2', '4', stock, fee, '5', segment, segment === 'women' ? 'womens' : segment === 'kids' ? 'youth' : 'mens'].join(',');
const csv = (...rows) => [header, ...rows].join('\n');

test('stages ten synthetic distinct styles without any production writes', () => {
  const variants = Array.from({ length: 10 }, (_, i) => variant('id' + i, 'sku' + i));
  const report = preflightOfficialSupplierCSV(csv(...variants, variant('out', 'out', 'US 8', '0')));
  assert.equal(report.distinctStyles, 10);
  assert.equal(report.outOfStockVariants, 1);
  assert.equal(report.mode, 'dry_run_only');
  assert.equal(report.items.length, 10);
  for (const row of report.items) {
    assert.equal(row.landedCostCents, 9000);
    assert.equal(row.suggestedRetailPriceCents, 13000);
    assert.equal(row.availableQuantity, 2);
    assert.equal(row.msrpCents, 16000);
    assert.equal(row.status, 'not_imported_or_published');
  }
});

test('multiple sizes count as one style; duplicate variants and conflicts are rejected', () => {
  const first = variant('id1', 'sku1');
  assert.throws(() => preflightOfficialSupplierCSV(csv(first, variant('id2', 'sku1', 'US 10'))), /Only 1/);
  assert.throws(() => preflightOfficialSupplierCSV(csv(first, variant('id2', 'SKU1', 'US9.5'))), /repeats/);
  assert.throws(() => preflightOfficialSupplierCSV(csv(first, variant('id2', 'sku1', 'US 10', '4', '5', 'women'))), /conflicts/);
});

test('unknown stock, missing fees or missing stable supplier IDs fail closed', () => {
  for (const row of [variant('id1', 'sku1', 'US 9.5', ''), variant('id1', 'sku1', 'US 9.5', '2', ''), variant('', 'sku1')]) {
    assert.throws(() => preflightOfficialSupplierCSV(csv(row), { minDistinctStyles: 1 }), /explicit|stable|exact USD/);
  }
});

test('strict headers, row width, stable IDs, stock and two-decimal USD amounts', () => {
  const first = variant('id1', 'sku1');
  const single = { minDistinctStyles: 1 };
  assert.throws(() => preflightOfficialSupplierCSV(header + ',unmapped\n' + first + ',value', single), /exact reviewed/);
  assert.throws(() => preflightOfficialSupplierCSV(csv(first + ',extra'), single), /header width/);
  assert.throws(() => preflightOfficialSupplierCSV(csv(first, variant('ID1', 'sku2')), single), /variant ID/);
  assert.throws(() => preflightOfficialSupplierCSV(csv(variant('id1', 'sku1', 'US 9.5', '2e0')), single), /integer stock/);
  assert.throws(() => preflightOfficialSupplierCSV(csv(variant('id1', 'sku1', 'US 9.5', '2', '1.005')), single), /exact USD/);
  assert.throws(() => preflightOfficialSupplierCSV(csv(variant('id1', 'sku1', 'US 8', '2', '5', 'kids')), single), /GS/);
});

test('MSRP is not asking price, and any supplied asking price must match preflight', () => {
  const first = variant('id1', 'sku1');
  const input = header + ',publish_price\n' + first;
  const single = { minDistinctStyles: 1 };
  assert.doesNotThrow(() => preflightOfficialSupplierCSV(input + ',130', single));
  assert.throws(() => preflightOfficialSupplierCSV(input + ',160', single), /publish price differs/);
});
