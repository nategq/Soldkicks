import { createReadStream } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalizeSupplierSize, splitSupplierCSV } from '../src/lib/supplier-catalog.ts';

const limit = 175000;
const style = value => typeof value === 'string' && /^(?=[A-Z0-9-]*[0-9])[A-Z0-9]{3,19}(?:-[A-Z0-9]{2,8})?$/.test(value.trim().toUpperCase()) ? value.trim().toUpperCase() : null;
const compact = value => value.replace(/-/g, '');
const gtin = value => {
  if (typeof value !== 'string' || !/^(?:\d{8}|\d{12,14})$/.test(value) || !/[1-9]/.test(value)) return null;
  const digits = value.padStart(14, '0');
  return Array.from(digits, Number).reduce((sum, n, i) => sum + n * (i % 2 ? 1 : 3), 0) % 10 === 0 ? digits : null;
};
const safeLabel = value => typeof value === 'string' && /^[\p{L}\p{N}][\p{L}\p{N} '&(),./+®™-]{0,99}$/u.test(value);

export function stageSupplierReview(csv, snapshot) {
  if (!snapshot || snapshot.format !== 'soldkicks-catalog-snapshot-v1' || !Array.isArray(snapshot.records)) {
    throw new Error('A reviewed local catalog snapshot is required.');
  }
  const styles = new Set();
  const compactStyles = new Set();
  const barcodes = new Set();
  for (const row of snapshot.records) {
    if (typeof row?.style_code !== 'string' || !Array.isArray(row.gtins)) throw new Error('Invalid catalog snapshot record.');
    const exact = row.style_code.trim().toUpperCase();
    if (!exact || exact.length > 64 || !/^[A-Z0-9][A-Z0-9 ._/-]*$/.test(exact)) throw new Error('Invalid catalog snapshot style.');
    styles.add(exact);
    compactStyles.add(exact.replace(/[^A-Z0-9]/g, ''));
    for (const value of row.gtins) {
      const normalized = gtin(value);
      if (!normalized) throw new Error('Invalid catalog snapshot GTIN.');
      barcodes.add(normalized);
    }
  }
  const [header, ...rows] = splitSupplierCSV(csv);
  if (!header || new Set(header).size !== header.length ||
      !['category', 'brand', 'sku', 'size'].every(key => header.includes(key)) ||
      !rows.length || rows.length > 100) throw new Error('Expected Supplier Hub CSV headers and 1–100 rows.');
  const candidates = [];
  const skipped = [];
  const seenByStyle = new Map();
  const seenByGtin = new Map();
  for (const [index, fields] of rows.entries()) {
    const row = index + 1; // Record index after the header, not a physical line number.
    if (fields.length !== header.length) throw new Error('Wrong column count in supplier record ' + row + '.');
    const values = Object.fromEntries(header.map((key, i) => [key, fields[i]]));
    if (values.category !== 'sneakers') {
      skipped.push({ row, reason: 'not_sneakers' });
      continue;
    }
    const sku = style(values.sku);
    const size = normalizeSupplierSize(values.size, 'sneakers');
    if (!sku || !size || !safeLabel(values.brand)) {
      skipped.push({ row, reason: 'invalid_identity' });
      continue;
    }
    const supplied = [values.upc, values.gtin].filter(Boolean);
    const codes = supplied.map(gtin);
    const code = codes[0] ?? null;
    if (codes.some(value => !value || value !== code)) {
      skipped.push({ row, reason: 'invalid_or_disagreeing_gtin' });
      continue;
    }
    const candidate = { row, brand: values.brand, sku, size, gtin: code, reasons: [] };
    if (styles.has(sku)) candidate.reasons.push('existing_style_do_not_replace');
    else if (compactStyles.has(compact(sku))) candidate.reasons.push('possible_style_collision');
    if (code && barcodes.has(code)) candidate.reasons.push('existing_barcode_do_not_reassign');
    const styleKey = compact(sku);
    const earlier = seenByStyle.get(styleKey) ?? [];
    for (const other of earlier) {
      if (other.sku !== sku || other.brand.toLowerCase() !== candidate.brand.toLowerCase() ||
          (other.size === size && other.gtin !== code)) {
        if (!other.reasons.includes('conflicting_supplier_identity')) other.reasons.push('conflicting_supplier_identity');
        if (!candidate.reasons.includes('conflicting_supplier_identity')) candidate.reasons.push('conflicting_supplier_identity');
      }
    }
    if (code) {
      const priorCodes = seenByGtin.get(code) ?? [];
      for (const other of priorCodes) {
        if (other.sku !== sku || other.size !== size || other.brand.toLowerCase() !== candidate.brand.toLowerCase()) {
          if (!other.reasons.includes('conflicting_supplier_barcode')) other.reasons.push('conflicting_supplier_barcode');
          if (!candidate.reasons.includes('conflicting_supplier_barcode')) candidate.reasons.push('conflicting_supplier_barcode');
        }
      }
      priorCodes.push(candidate);
      seenByGtin.set(code, priorCodes);
    }
    earlier.push(candidate);
    seenByStyle.set(styleKey, earlier);
    candidates.push(candidate);
  }
  return {
    format: 'soldkicks-supplier-review-v1',
    mode: 'review_only_no_writes',
    requiredEvidence: ['official exact model and style code', 'box label or brand-authorized size and GTIN evidence', 'explicit photo display and indexing rights'],
    candidates: candidates.map(candidate => ({ ...candidate, disposition: candidate.reasons.length ? 'hold_conflict_or_existing' : 'needs_independent_review' })),
    skipped,
  };
}

async function readBounded(path) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('Each input file is limited to 175 KB.');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [, , csvPath, snapshotPath, ...rest] = process.argv;
    if (!csvPath || !snapshotPath || rest.length || csvPath.startsWith('-') || snapshotPath.startsWith('-')) {
      throw new Error('Usage: node scripts/smartscan-supplier-review.mjs <supplier.csv> <catalog-snapshot.json>');
    }
    const [csv, raw] = await Promise.all([readBounded(csvPath), readBounded(snapshotPath)]);
    process.stdout.write(JSON.stringify(stageSupplierReview(csv, JSON.parse(raw)), null, 2) + '\n');
  } catch (error) {
    // Do not echo supplier input, embedded URLs, JSON parser fragments, or filesystem paths.
    const message = error instanceof SyntaxError ? 'Invalid catalog snapshot JSON.' :
      error?.code || error instanceof TypeError ? 'Could not read valid UTF-8 input files.' : error.message;
    process.stderr.write(message + '\n');
    process.exitCode = 1;
  }
}
