import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {sellerCountryCanList,sellerCountryOptions,sellerOnboardingRoute,stripeCountry} from '../src/lib/seller-country.ts';

const opts={mode:'test',linked:false,previewCountry:null};

test('every allowlisted foreign country is onboarding-only and requires explicit sandbox',()=>{
  assert.equal(sellerCountryOptions.length,33);
  for(const {code} of sellerCountryOptions){
    if(code==='US')continue;
    assert.deepEqual(sellerOnboardingRoute({...opts,requested:code}),{kind:'preview',country:code});
    assert.deepEqual(sellerOnboardingRoute({...opts,mode:'live',requested:code}),{kind:'unavailable'});
    assert.deepEqual(sellerOnboardingRoute({...opts,mode:undefined,requested:code}),{kind:'unavailable'});
    assert.equal(sellerCountryCanList(code),false);
  }
});

test('unsupported countries are denied and an existing linked country cannot be changed',()=>{
  for(const code of ['CN','MX','AU','IS','XX','ca','CA '])
    assert.equal(sellerOnboardingRoute({...opts,requested:code}).kind,'unavailable');
  assert.equal(sellerOnboardingRoute({...opts,linked:true,requested:'CA'}).kind,'locked');
  assert.equal(sellerOnboardingRoute({...opts,previewCountry:'FR',requested:'DE'}).kind,'locked');
  assert.equal(sellerOnboardingRoute({...opts,previewCountry:'FR',requested:'US'}).kind,'locked');
  assert.deepEqual(sellerOnboardingRoute({...opts,previewCountry:'FR'}),{kind:'preview',country:'FR'});
});

test('existing US and country-unknown legacy flows retain their defaults; sandbox never overwrites live',()=>{
  assert.deepEqual(sellerOnboardingRoute({...opts,linked:true}),{kind:'us',country:'US'});
  assert.deepEqual(sellerOnboardingRoute({...opts,mode:'live',previewCountry:'FR'}),{kind:'us',country:'US'});
  assert.equal(sellerCountryCanList(null,null),true);
  assert.equal(sellerCountryCanList('US',null),true);
  assert.equal(sellerCountryCanList('US','US'),true);
  assert.equal(sellerCountryCanList(null,'FR'),false);
  assert.equal(sellerCountryCanList('GB','US'),false);
  assert.equal(stripeCountry('gb'),null);
  assert.equal(stripeCountry('GB'),'GB');
});

test('SQL and server use the same foreign Preview allowlist',()=>{
  const migration=readFileSync(new URL('../supabase/migrations/20261204184000_seller_stripe_country.sql',import.meta.url),'utf8');
  const codes=Array.from(migration.match(/stripe_preview_country in \(([\s\S]+?)\)/)[1].matchAll(/'([A-Z]{2})'/g),match=>match[1]).sort();
  const expected=sellerCountryOptions.map(option=>option.code).filter(code=>code!=='US').sort();
  assert.deepEqual(codes,expected);
});
