import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { footwearLocaleUnit, localizedFootwear } from '../src/lib/localized-footwear.ts'

const nike = { brand: 'Air Jordan', footwear_category: 'men', footwear_sizing: 'mens', us_size: '9.0', size_system: 'US' }

test('Nike / Jordan sizes come from the fit chart and use the preferred browser region', () => {
  for (const [locale, label] of [
    ['en-US', 'US M 9 / W 10.5'], ['en-GB', 'UK 8'], ['de-DE', 'EU 42.5'],
    ['ja-JP', 'CM 27'], ['zh-Hans-CN', 'CN 270'],
  ]) assert.equal(localizedFootwear(nike, [locale]).label, label)
  assert.equal(localizedFootwear({ ...nike, size_system: 'EU', us_size: 42.5 }, ['en-US']).label, 'US M 9 / W 10.5')
  assert.equal(localizedFootwear({ ...nike, footwear_category: 'women', footwear_sizing: 'womens', us_size: 7.5 }, ['en-GB']).label, 'UK 5')
})

test('adidas third sizes are exact; unsupported CN labels and fractional EU inputs are not invented', () => {
  const item = { ...nike, brand: 'adidas', us_size: 9 }
  assert.equal(localizedFootwear(item, ['fr-FR']).label, 'EU 42 2/3')
  assert.equal(localizedFootwear(item, ['zh-CN']).label, 'US M 9')
  assert.equal(localizedFootwear(item, ['en-US']).label, 'US M 9 / W 10')
  assert.equal(localizedFootwear({ ...item, size_system: 'EU', us_size: '42.5' }, ['en-US']).label, 'EU 42.5')
  assert.equal(localizedFootwear({ ...item, size_system: 'EU', us_size: '42 2/3' }, ['en-US']).label, 'US M 9 / W 10')
})

test('New Balance length measurements are not presented as equivalent labels', () => {
  const item = { ...nike, brand: 'New Balance' }
  assert.equal(localizedFootwear(item, ['de-DE']).label, 'EU 42.5')
  assert.equal(localizedFootwear(item, ['ja-JP']).label, 'US M 9')
  assert.equal(localizedFootwear(item).equivalents.CM, undefined)
})

test('GS uses brand and youth size, not adult labels', () => {
  const gs = { ...nike, footwear_category: 'kids', footwear_sizing: null, us_size: 6 }
  assert.equal(localizedFootwear(gs, ['en-US']).label, 'US 6Y')
  assert.equal(localizedFootwear(gs, ['zh-CN']).label, 'CN 240')
  assert.equal(localizedFootwear({ ...gs, brand: 'adidas' }, ['de-DE']).label, 'EU 38 2/3')
  assert.equal(localizedFootwear({ ...gs, brand: 'New Balance' }, ['de-DE']).label, 'EU 38.5')
  assert.equal(localizedFootwear({ ...gs, footwear_sizing: 'mens' }, ['de-DE']).label, 'US 6')
  assert.equal(localizedFootwear({ ...gs, us_size: 12 }, ['de-DE']).label, 'US 12')
})

test('unknown brands, unlabeled scales, and streetwear preserve original size data', () => {
  const item = { ...nike, brand: 'Unknown', us_size: 9 }
  assert.equal(localizedFootwear(item, ['de-DE']).label, 'US M 9')
  assert.equal(localizedFootwear({ ...item, product_category: 'streetwear', apparel_size: 'XL' }, ['de-DE']).label, 'Size XL')
  assert.equal(localizedFootwear({ ...nike, footwear_category: 'unisex', footwear_sizing: null }, ['ja-JP']).label, 'US 9')
  assert.equal(localizedFootwear({}).label, 'Size not listed')
})

test('locale is explicit and stays in the browser without location permission or persistence', () => {
  assert.equal(footwearLocaleUnit(['en', 'en-GB']), 'UK')
  assert.equal(footwearLocaleUnit(['not_a_locale', 'es-ES']), 'EU')
  assert.equal(footwearLocaleUnit(['zh-Hant-TW', 'zh-CN']), 'US')
  assert.equal(footwearLocaleUnit(['en']), 'US')
  const component = readFileSync(new URL('../src/components/LocalizedFootwear.tsx', import.meta.url), 'utf8')
  assert.match(component, /navigator\.languages/)
  assert.doesNotMatch(component, /geolocation|fetch\(|localStorage|sessionStorage|document\.cookie/)
  assert.match(component, /showSize && interactive/)
})
