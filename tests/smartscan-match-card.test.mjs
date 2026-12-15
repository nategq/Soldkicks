import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../src/app/scan/scanner.tsx', import.meta.url), 'utf8');
const card = source.slice(source.indexOf('aria-label="Side-by-side sneaker comparison"'), source.indexOf('{referencePicker}', source.indexOf('aria-label="Side-by-side sneaker comparison"')));

test('SmartScan shows scan left, approved reference right, and details beneath both', () => {
  assert.match(card, /grid-cols-2[\s\S]*?<Snapshot src=\{photoUrl\}[\s\S]*?<Snapshot src=\{reviewedReference\}[\s\S]*?current&&<div className="col-span-2[\s\S]*?displayName\(current\)[\s\S]*?Style code \(SKU\)[\s\S]*?Colorway[\s\S]*?Original U.S. retail \(MSRP\)/);
  assert.match(source, /Intl\.NumberFormat\('en-US',\{style:'currency',currency:'USD'\}\)/);
  assert.match(card, /current.source==='catalog'&&typeof current.retailPrice==='number'[\s\S]*?dollars.format\(current.retailPrice\):'Retail price unverified'/);
  assert.match(card, /No approved reference photo available/);
});

test('SmartScan offers the existing listing and catalog destinations for a catalog match', () => {
  assert.match(card, /current.source==='catalog'[\s\S]*?#library-sellers[\s\S]*?Find on SoldKicks[\s\S]*?Footwear Library[\s\S]*?href="\/sell\/post"[\s\S]*?List a Pair/);
});
