// Local, read-only preflight for a reviewed SoldKicks-template supplier CSV.
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { moneyCents, parseSupplierCSV, splitSupplierCSV } from '../src/lib/supplier-catalog.ts';
import { estimateOfficialMarketPrice } from '../src/lib/official-market-pricing.ts';

const required = [
  'source_id', 'title', 'category', 'brand', 'sku', 'size', 'photos', 'cost', 'retail',
  'shipping', 'shipping_min_days', 'shipping_max_days', 'stock', 'sourcing_fees', 'sourcing_tax',
  'market_segment', 'size_scale',
];
const accepted = new Set([...required, 'publish_price']);
const cents = (value, index, field) => {
  if (!/^[0-9]{1,5}(?:\.[0-9]{1,2})?$/.test(value)) {
    throw new Error(`CSV row ${index + 2} needs an exact USD ${field} amount (at most two decimal places).`);
  }
  const amount = moneyCents(value);
  if (amount > 1_000_000 || (amount === 0 && (field === 'cost' || field === 'retail'))) {
    throw new Error(`CSV row ${index + 2} has a USD ${field} amount outside the Supplier Hub limits.`);
  }
  return amount;
};

export function preflightOfficialSupplierCSV(csv, { minDistinctStyles = 10 } = {}) {
  if (!Number.isSafeInteger(minDistinctStyles) || minDistinctStyles < 1 || minDistinctStyles > 100) {
    throw new Error('Expected a minimum between 1 and 100 distinct styles.');
  }
  const [header, ...rows] = splitSupplierCSV(csv);
  if (!header || new Set(header).size !== header.length || required.some(key => !header.includes(key))
      || header.some(key => !accepted.has(key)) || rows.length < 1 || rows.length > 100) {
    throw new Error('Provide 1–100 variants and the exact reviewed Supplier Hub CSV headers.');
  }
  const sourceIds = new Set();
  const reviewed = rows.map((row, index) => {
    if (row.length !== header.length) throw new Error(`CSV row ${index + 2} does not match the header width.`);
    const fields = Object.fromEntries(header.map((key, column) => [key, row[column]]));
    if (!fields.source_id || !/^\d{1,5}$/.test(fields.stock) || Number(fields.stock) > 10000) {
      throw new Error(`CSV row ${index + 2} needs a stable supplier variant ID and explicit integer stock from 0 to 10000.`);
    }
    if (sourceIds.has(fields.source_id.toLowerCase())) throw new Error(`CSV row ${index + 2} repeats a supplier variant ID.`);
    sourceIds.add(fields.source_id.toLowerCase());
    if (fields.category !== 'sneakers') throw new Error(`CSV row ${index + 2} must be a sneaker.`);
    const validScale = {
      men: ['mens'], women: ['womens'], unisex: ['mens', 'womens'], kids: ['youth'],
    };
    if (!Object.hasOwn(validScale, fields.market_segment)
      || !validScale[fields.market_segment].includes(fields.size_scale)) {
      throw new Error(`CSV row ${index + 2} needs a verified market_segment and corresponding size_scale.`);
    }
    if (![fields.shipping_min_days, fields.shipping_max_days].every(days => /^[1-9]\d?$/.test(days))) {
      throw new Error(`CSV row ${index + 2} needs explicit integer shipping days.`);
    }
    return {
      fields,
      wholesaleCostCents: cents(fields.cost, index, 'cost'),
      msrpCents: cents(fields.retail, index, 'retail'),
      shippingCents: cents(fields.shipping, index, 'shipping'),
      sourcingFeesCents: cents(fields.sourcing_fees, index, 'sourcing fees'),
      sourcingTaxCents: cents(fields.sourcing_tax, index, 'sourcing tax'),
      publishPriceCents: header.includes('publish_price') ? cents(fields.publish_price, index, 'publish price') : null,
    };
  });

  const variants = parseSupplierCSV(csv);
  const seen = new Set();
  const segments = new Map();
  const selected = [];
  variants.forEach((variant, index) => {
    const sourceRow = reviewed[index];
    const { fields } = sourceRow;
    if (variant.cost_cents !== sourceRow.wholesaleCostCents || variant.retail_cents !== sourceRow.msrpCents
      || variant.shipping_cents !== sourceRow.shippingCents || variant.stock !== Number(fields.stock)) {
      throw new Error(`CSV row ${index + 2} differs from the Supplier Hub staging values.`);
    }
    const amount = Number(variant.size.split(' ')[1]);
    if (fields.size_scale === 'youth' && amount > (variant.size.startsWith('US ') ? 7 : 40)) {
      throw new Error(`CSV row ${index + 2} is outside the supported GS/Kids size range.`);
    }
    const style = [variant.brand, variant.sku].map(value => value.toLowerCase()).join(':');
    const sizing = [fields.market_segment, fields.size_scale, variant.size.split(' ')[0]].join(':');
    if (segments.has(style) && segments.get(style) !== sizing) {
      throw new Error(`CSV row ${index + 2} conflicts with the category or sizing system for the same branded SKU.`);
    }
    segments.set(style, sizing);
    const key = style + ':' + variant.size;
    if (seen.has(key)) throw new Error(`CSV row ${index + 2} repeats a branded SKU and size.`);
    seen.add(key);

    const pricing = estimateOfficialMarketPrice({
      itemAskCents: variant.cost_cents,
      sourcingFeesCents: sourceRow.sourcingFeesCents,
      shippingCents: variant.shipping_cents,
      sourcingTaxCents: sourceRow.sourcingTaxCents,
    });
    if (!variant.stock) return;
    if (pricing.priceCents > 1_000_000) throw new Error(`CSV row ${index + 2} exceeds the Supplier Hub price ceiling.`);
    if (sourceRow.publishPriceCents !== null && sourceRow.publishPriceCents !== pricing.priceCents) {
      throw new Error(`CSV row ${index + 2} publish price differs from the modeled Official Drops price.`);
    }
    selected.push({ style, variant, marketSegment: fields.market_segment, sizeScale: fields.size_scale, ...pricing });
  });
  const distinctStyles = new Set(selected.map(row => row.style)).size;
  if (distinctStyles < minDistinctStyles) {
    throw new Error(`Only ${distinctStyles} in-stock distinct styles; at least ${minDistinctStyles} required.`);
  }
  return {
    mode: 'dry_run_only',
    distinctStyles,
    outOfStockVariants: variants.length - selected.length,
    // This report is private: wholesale costs and supplier source IDs are not storefront fields.
    items: selected.map(({ variant, ...row }) => ({
      model: variant.title, brand: variant.brand, sku: variant.sku, size: variant.size,
      sourceId: variant.source_id, wholesaleCostCents: variant.cost_cents, msrpCents: variant.retail_cents,
      suggestedRetailPriceCents: row.priceCents, landedCostCents: row.deliveredCostCents,
      estimatedContributionCents: row.estimatedContributionCents, availableQuantity: variant.stock,
      status: 'not_imported_or_published', marketSegment: row.marketSegment, sizeScale: row.sizeScale,
    })),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/official-supplier-preflight.mjs reviewed.csv');
    const file = await open(process.argv[2], 'r');
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 175000) throw new Error('Provide a CSV file no larger than 175 KB.');
      // Bound the actual read even if another program changes the file during preflight.
      const buffer = Buffer.alloc(175001);
      let read = 0;
      while (read < buffer.length) {
        const { bytesRead } = await file.read(buffer, read, buffer.length - read);
        if (bytesRead === 0) break;
        read += bytesRead;
      }
      if (read > 175000) throw new Error('Provide a CSV file no larger than 175 KB.');
      const csv = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, read));
      console.log(JSON.stringify(preflightOfficialSupplierCSV(csv), null, 2));
    } finally {
      await file.close();
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Supplier preflight failed.');
    process.exitCode = 1;
  }
}
