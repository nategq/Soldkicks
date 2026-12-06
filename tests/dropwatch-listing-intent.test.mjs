import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {captureListingIntent,listingIntentPath,listingIntentTtlSeconds,releaseIntentId,releaseListingResume} from '../src/lib/dropwatch-listing-intent.ts';

const release='95db32e9-52fe-47c2-b350-7f57a32e71a2';
const params=new URLSearchParams({release});
const headers=new Headers();

test('captures a single validated release only on an explicit listing GET',()=>{
  assert.equal(captureListingIntent('/sell/post',params,headers,'GET'),release);
  assert.equal(captureListingIntent('/sell/post',params,headers,'POST'),null);
  assert.equal(captureListingIntent('/profile',params,headers,'GET'),null);
  assert.equal(captureListingIntent('/sell/post',new URLSearchParams({release:'https://example.com'}),headers,'GET'),null);
  assert.equal(captureListingIntent('/sell/post',new URLSearchParams('release='+release+'&release='+release),headers,'GET'),null);
  assert.equal(releaseIntentId(release.toUpperCase()),release);
});

test('browser and Next prefetch cannot store a listing intent',()=>{
  for(const hint of [new Headers({'next-router-prefetch':'1'}),new Headers({'purpose':'prefetch'}),new Headers({'sec-purpose':'prefetch;prerender'})]){
    assert.equal(captureListingIntent('/sell/post',params,hint,'GET'),null);
  }
});

test('verified sellers resume a draft; buyers can only view seller account status',()=>{
  assert.equal(releaseListingResume('verified',release),'/sell/post?release='+release);
  for(const role of ['buyer','legacy','admin',undefined])assert.equal(releaseListingResume(role,release),'/profile?view=seller');
  assert.equal(releaseListingResume('verified','//example.com'),null);
  assert.equal(releaseListingResume('buyer',null),null);
});

test('sign-in validates a public release and clears the scoped cookie once',()=>{
  assert.equal(listingIntentPath,'/auth/studio');
  assert.equal(listingIntentTtlSeconds,1200);
  const route=readFileSync(new URL('../src/app/auth/studio/route.ts',import.meta.url),'utf8');
  assert.match(route,/findPublicDrop\(client,releaseId\)/);
  assert.match(route,/httpOnly:true/);
  assert.match(route,/maxAge:0/);
  const releaseActions=readFileSync(new URL('../src/components/DropWatchReleaseActions.tsx',import.meta.url),'utf8');
  assert.match(releaseActions,/href=\{links\.sell\} prefetch=\{false\}/);
});
