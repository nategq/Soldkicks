import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const form=readFileSync(new URL('../src/app/sell/post/form.tsx',import.meta.url),'utf8');
const studio=readFileSync(new URL('../src/app/sell/studio/studio.tsx',import.meta.url),'utf8');
const listings=readFileSync(new URL('../src/app/api/listings/route.ts',import.meta.url),'utf8');

test('offline and rehearsal queue submissions omit opening price and never require auction timing',()=>{
  assert.match(form,/price_cents:mode==='live_auction'&&\(!studio\|\|studio\.deferAuctionTerms\)\?undefined:cents\('price'\)/);
  assert.match(form,/const timing=mode==='timed_auction'\?readAuctionTiming\(form\):null/);
  assert.match(form,/studio&&!studio\.deferAuctionTerms&&<>\s*<label>Starting price/);
  assert.match(form,/value="save-live-queue"[\s\S]*?!studio\?\.deferAuctionTerms&&<button type="submit"/);
  assert.match(listings,/listing\.listing_type!=='live_auction' && listing\.price_cents===undefined/);
  assert.match(listings,/status:listing\.listing_type==='live_auction'\?'queued':'active'/);
});
test('only rehearsal defers terms and embeds list/scan without leaving the host screen',()=>{
  assert.match(studio,/deferAuctionTerms:winnerEntrySandbox/);
  assert.match(studio,/getPhotoVideoSource:activeSession\?\.live&&room\.status==='live'\?getBroadcastVideo/);
  assert.match(studio,/onStartSmartScan:winnerEntrySandbox&&activeSession\?\.live&&room\.status==='live'\?\(\)=>setSmartScanEnabled\(true\)/);
  assert.match(studio,/void action\(\{type:'prepare-room',listingId:listing\.id,openingBidCents\}\)/);
  assert.match(studio,/void action\(\{type:'start-room'\}\)/);
  assert.match(studio,/disabled=\{busy\|\|typeof required!=='number'\|\|required<1\|\|ready<required\}/);
});
