import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const listing=readFileSync(new URL('../src/app/sell/post/form.tsx',import.meta.url),'utf8');
const postPage=readFileSync(new URL('../src/app/sell/post/page.tsx',import.meta.url),'utf8');

test('seller posting combines upload, native photo and shared SmartScan paths in one editable form',()=>{
 assert.match(postPage,/seller\.seller_verified\?<ListingForm/);
 for(const label of ['Upload Photos','Take Photos','Scan with SmartScan™'])assert.ok(listing.includes(label));
 assert.match(listing,/type="file" accept="image\/\*" capture="environment"/);
 assert.match(listing,/scanOpen&&<SmartScan/);
 assert.match(listing,/setFiles\(current=>\[\.\.\.current,\.\.\.next\]\)/);
 assert.match(listing,/Your Listing Photo[\s\S]*Matched Reference Sneaker/);
 assert.match(listing,/photoCount<listingPhotoCount\.min/);
 assert.match(listing,/\(detected\|\|initialMatch\)&&!matchConfirmed/);
 assert.match(listing,/I reviewed and confirmed the suggested listing details against my pair/);
 assert.equal(listing.match(/<form ref=\{formRef\}/g)?.length,1);
});

test('live snapshot reads the already mounted stream and queued-save callback does not pin',()=>{
 assert.match(listing,/const source=studio\.getPhotoVideoSource\(\)/);
 assert.match(listing,/ctx\.drawImage\(source,0,0,canvas\.width,canvas\.height\)/);
 assert.doesNotMatch(listing,/getUserMedia|stopTracks/);
 assert.match(listing,/if\(studio&&queueOnly\)\{[\s\S]*?studio\.onQueueSaved\?\.\(id\);\s*\}else if\(studio\)\{\s*await studio\.pin/);
});
