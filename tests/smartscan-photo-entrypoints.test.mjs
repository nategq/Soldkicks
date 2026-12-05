import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('public SmartScan and authenticated photo lookup share the scanner without serving the photo picker publicly',()=>{
  const guest=source('src/app/scan/page.tsx');
  const photo=source('src/app/scan/photo/page.tsx');
  assert.match(guest,/import PublicScanner from '\.\/scanner'/);
  assert.doesNotMatch(guest,/mode="photo"|\/scan\/photo/);
  assert.match(photo,/import SharedScanner from '\.\.\/scanner'/);
  assert.match(photo,/if\(!await viewer\(\)\)redirect\('\/login'\)/);
  assert.match(photo,/robots:\{index:false,follow:false\}/);
  assert.match(photo,/<SharedScanner mode="photo"\/>/);
});

test('buyer and seller menus distinguish both lookup methods',()=>{
  for(const path of ['src/app/profile/page.tsx','src/components/SellerDrawer.tsx']){
    const menu=source(path);
    assert.match(menu,/SmartScan™ — Automatic Scan',href:'\/scan'/);
    assert.match(menu,/Take or Upload a Photo',href:'\/scan\/photo'/);
  }
});

test('listing mode switches remount only the scanner and only automatic scanning borrows broadcast video',()=>{
  const panel=source('src/components/SmartScan.tsx');
  assert.match(panel,/useState<'automatic'\|'photo'>\('automatic'\)/);
  assert.match(panel,/key=\{mode\} mode=\{mode\} disabled=\{disabled\} getVideoSource=\{mode==='automatic'\?getVideoSource:undefined\}/);
  assert.match(panel,/Use for Live Queue':'Use for Listing/);
  assert.match(panel,/auctionAction\?\.\(match,close\)/);
  assert.match(panel,/onManual\(\);\}\}>Manual Entry/);
  const listing=source('src/app/sell/post/form.tsx');
  assert.match(listing,/photoFits=Boolean\(photo&&extensions\[photo\.type\]&&photo\.size>0&&photo\.size<=8388608\)/);
  assert.match(listing,/photo&&photoFits&&photoCount<listingPhotoCount\.max/);
});
