import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const file=relative=>readFileSync(new URL(relative,import.meta.url),'utf8');

test('verified live Buy Now configuration exposes a separate seller setup link in the Account seller workspace',()=>{
  const profile=file('../src/app/profile/page.tsx');
  const sellerTools=profile.slice(profile.indexOf('async function SellerTools'));
  assert.match(profile,/await viewer\(\);\s*if\(!user\) redirect\('\/login'\)/);
  assert.match(profile,/params.view==='seller'[\s\S]*?<SellerTools user=\{user\} separate\/>/);
  assert.match(sellerTools,/const buyNow=ordinarySettings\(\)/);
  assert.match(sellerTools,/buyNow\?\.livemode&&<section[\s\S]*?buyNow\.onboardingOnly&&[\s\S]*?buyer checkout are not open yet[\s\S]*?href=\{ordinarySellerPage\}[^>]*>Set up Buy Now selling<\/Link>/);
  assert.match(file('../src/lib/ordinary-buy-now-onboarding.ts'),/ordinarySellerPage='\/sell\/ordinary'/);
  assert.match(sellerTools,/openSetup&&!privateSetup&&<section[\s\S]*?href=\{openSellerSetupPath\}/);
  assert.match(sellerTools,/<SellerSetupStatus privateSetup=\{privateSetup\}/);
});
