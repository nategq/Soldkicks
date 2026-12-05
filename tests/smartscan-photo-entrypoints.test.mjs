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

test('photo lookup shares the full recognition waterfall and only offers a re-encoded image to optional Vision',()=>{
  const scanner=source('src/app/scan/scanner.tsx');
  const camera=source('src/app/scan/local-camera.ts');
  const photo=scanner.split('async function scanPhoto(')[1].split('function showCameraResult(')[0];
  assert.match(photo,/await inspectAutomaticScan\(photo/);
  assert.match(photo,/if\(!catalog\?\.visionAvailable\|\|!catalog.verificationToken\)return/);
  assert.match(photo,/await prepareVisionPhoto\(file,scanDeadline\(signal,4000\)\)/);
  assert.match(photo,/vision.tryVision\(sanitized,catalog,signal\)/);
  assert.doesNotMatch(photo,/vision.tryVision\((photo|file),/);
  assert.match(camera,/async function prepareVisionPhoto[\s\S]*?canvas.toBlob\(resolve,'image\/jpeg',quality\)/);
  assert.match(scanner,/{mode==='photo'&&<SmartScanVisionConsent offer=\{vision.offer\}\/>}/);
});

test('borrowed autostart opens shared scanner and Back notifies its host without owning tracks',()=>{
  const scanner=source('src/app/scan/scanner.tsx');
  const borrow=scanner.split('if(getVideoSource){')[1].split('}else{')[0];
  assert.match(borrow,/const shared=source\?\.srcObject/);
  assert.match(borrow,/media=new MediaStream\(tracks\)/);
  assert.doesNotMatch(borrow,/ownedStream|\.stop\(|openSmartScanStream|getUserMedia/);
  assert.equal((scanner.match(/onCameraClose\?\.\(\)/g)||[]).length,1);
  assert.match(scanner,/onClose=\{\(\)=>\{closeCamera\(\);if\(fromCamera\)clear\(\);onCameraClose\?\.\(\);\}\}/);
});
