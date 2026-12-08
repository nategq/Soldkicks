import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('one-use signup, sign-in and reset buttons bind to the project Site URL, not live SoldKicks',()=>{
  for(const [name,type] of [['confirm-signup','signup'],['magic-link','magiclink'],['reset-password','recovery']]){
    const template=read('supabase/templates/soldkicks-'+name+'.html');
    assert.ok(template.includes('href="{{ .SiteURL }}/auth/email?type='+type+'#token_hash={{ .TokenHash }}"'));
    assert.doesNotMatch(template,/https:\/\/(?:www\.)?soldkicks\.com\//i);
  }
});

test('Stripe email and authenticator instructions are seller-only and a redirect does not verify the account',()=>{
  const template=read('supabase/templates/soldkicks-confirm-signup.html');
  assert.match(template,/signup_intent\) "seller" \}\}[^{}]+authenticator code[^{}]+\{\{ else \}\}[^{}]+Verify your email/);
  const seller=read('src/app/profile/actions.tsx');
  assert.match(seller,/mode==='seller'&&!verified&&<section[\s\S]+authenticator app[\s\S]+<\/section>\}/);
  assert.match(seller,/stripeReturn==='returned'[\s\S]+Seller verification is not complete yet/);
  assert.match(read('src/app/api/stripe/onboard/route.ts'),/independentSellerOnboardingEnabled\(process.env\)\)await syncSeller\(\);/);
});
