import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('the ordinary entry uses the exact core eligibility check and is not publicly discoverable',()=>{
  const page=read('src/app/sell/ordinary-sandbox/page.tsx');
  const gate=read('src/lib/ordinary-seller-sandbox-entry.ts');
  assert.match(page,/if\(!ordinarySandboxHostedAvailable\(\)\|\|!canShowOrdinarySandboxSetup\(await viewer\(\)\)\)notFound\(\)/);
  assert.match(page,/robots:\{index:false,follow:false\}/);
  assert.match(gate,/import 'server-only'/);
  assert.match(gate,/ordinarySandboxHostedAvailable\(\)&&ordinarySandboxEntryAvailable\(user\?/);
  const profile=read('src/app/profile/page.tsx');
  assert.match(profile,/const ordinarySetup=canShowOrdinarySandboxSetup\(user\);/);
  assert.match(profile,/const onboardingOpen=!ordinarySetup&&independentSellerOnboardingEnabled/);
  assert.match(profile,/ordinarySetup&&<section/);
  const post=read('src/app/sell/post/page.tsx');
  assert.ok(post.indexOf('if(canShowOrdinarySandboxSetup(user))')<post.indexOf('await syncSeller()'));
});
test('return marker is display-only; authoritative status is refetched and cannot grant live powers',()=>{
  const form=read('src/app/sell/ordinary-sandbox/setup.tsx');
  assert.match(form,/returned&&<p>Back from Stripe/);
  assert.match(form,/fetch\(endpoint\+'\/status',\{signal:controller.signal,cache:'no-store',credentials:'same-origin',redirect:'error'\}\)/);
  assert.match(form,/Sandbox\. This does not enable listing, checkout, auctions, or payouts/);
  assert.doesNotMatch(form,/href="\/(?:sell\/studio|sell\/post)"|seller_verified/);
});
test('onboarding requires explicit consent and only redirects to Stripe-hosted setup',()=>{
  const form=read('src/app/sell/ordinary-sandbox/setup.tsx');
  assert.match(form,/if\(!consent\|\|sending.current/);
  assert.match(form,/JSON.stringify\(\{consent:consentType,country:'US'\}\)/);
  assert.match(form,/url.origin==='https:\/\/connect.stripe.com'&&url.pathname.startsWith\('\/setup\/'\)&&!url.username&&!url.password&&!url.hash/);
  assert.match(form,/Use Stripe test details|Enter Stripe test details/);
});
