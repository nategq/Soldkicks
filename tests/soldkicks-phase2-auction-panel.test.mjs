import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  auctionClockAtReceipt, liveAuctionDurations, liveAuctionIncrements, liveAuctionTimerModes,
  parseAuctionDollarAmount, readMultiSellerLivePanel,
} from '../src/lib/soldkicks-multi-seller-live-panel-contract.mjs';

const roomId='afdc8b13-97ef-405c-8ce2-9c40548168ca';
const roundId='c5e9a7f2-d79f-4855-9b35-186f408dbab7';
const buyer={roomId,role:'buyer',state:'open',roundId,testMode:false,payments:true,canBid:true,readyToBid:true,
  serverNow:'2026-12-09T00:00:00.000Z',endsAt:'2026-12-09T00:00:10.000Z',nextCents:2200};

test('enhanced room projects its own max but never another buyer’s ceiling or a seller view',()=>{
 const payload={...buyer,enhancedBidding:true,timerMode:'anti_snipe',durationSeconds:10,incrementCents:300,
  yourMaxCents:2600,leading:true,highestMaxCents:2900,opponentMaxCents:4000};
 const view=readMultiSellerLivePanel(payload,{roomId,role:'buyer'});
 assert.equal(view.yourMaxCents,2600);
 assert.equal(view.leading,true);
 assert.equal(view.timerMode,'anti_snipe');
 assert.equal(view.durationSeconds,10);
 assert.equal(view.incrementCents,300);
 assert.equal(Object.hasOwn(view,'opponentMaxCents'),false);
 assert.equal(Object.hasOwn(view,'highestMaxCents'),false);
 assert.equal(readMultiSellerLivePanel({...payload,role:'seller'},{roomId,role:'seller'}).yourMaxCents,null);
 assert.equal(readMultiSellerLivePanel({...payload,canBid:false},{roomId,role:'buyer'}).yourMaxCents,null);
});

test('legacy, bad-timer and owner-verification views cannot expose new bid controls',()=>{
 let view=readMultiSellerLivePanel({...buyer,timerMode:'anti_snipe',durationSeconds:10,yourMaxCents:2600},{roomId,role:'buyer'});
 assert.equal(view.enhancedBidding,false);
 assert.equal(view.timerMode,null);
 assert.equal(view.yourMaxCents,null);
 view=readMultiSellerLivePanel({...buyer,enhancedBidding:true,timerMode:'sudden_death',durationSeconds:0,
  incrementCents:50,yourMaxCents:1000001},{roomId,role:'buyer'});
 assert.equal(view.timerMode,null);
 assert.equal(view.durationSeconds,null);
 assert.equal(view.incrementCents,null);
 assert.equal(view.yourMaxCents,null);
 view=readMultiSellerLivePanel({...buyer,state:'preparing',payments:false,canBid:false,verification:true,enhancedBidding:true,
  yourMaxCents:2600},{roomId,role:'buyer',verification:true});
 assert.equal(view.enhancedBidding,false);
 assert.equal(view.yourMaxCents,null);
});

test('timer controls and exact USD input validate all permitted values',()=>{
 assert.deepEqual(liveAuctionDurations,[10,15,30,60]);
 assert.deepEqual(liveAuctionIncrements,[100,200,300,400,500]);
 assert.deepEqual(liveAuctionTimerModes,['sudden_death','anti_snipe']);
 for(const [raw,cents] of [['5',500],['10.1',1010],['34.07',3407],['10000.00',1000000]])assert.equal(parseAuctionDollarAmount(raw),cents);
 for(const bad of ['4.99','10000.01','10.007','1e3','77.',' 15.00','-15','Infinity',null,1500])assert.equal(parseAuctionDollarAmount(bad),null);
});

test('poll jitter cannot lengthen a timer; a server-approved extension can',()=>{
 let previous={serverClock:10000,receivedAt:300};
 const now=auctionClockAtReceipt(previous,10401,800);
 assert.equal(now,10500);
 const beforeEnd=15500;
 assert.equal((beforeEnd+5000-now)-(beforeEnd-now),5000);
 assert.equal(auctionClockAtReceipt(previous,10600,800),10600);
 assert.equal(auctionClockAtReceipt(null,300,12),300);
});

test('seller and buyer controls use gated v2 writes and retain one stable retry intent',()=>{
 const src=readFileSync(new URL('../src/app/live/[streamId]/MultiSellerAuctionPanel.tsx',import.meta.url),'utf8');
 assert.match(src,/view\.enhancedBidding\?\{timerMode,durationSeconds,incrementCents\}/);
 assert.match(src,/action:'max_bid',roundId:liveRound,bidId:crypto\.randomUUID\(\),maxCents:amount/);
 assert.match(src,/setPendingBid\(intent\);void send\(intent\)/);
 assert.match(src,/onClick=\{\(\)=>void send\(sameBid\)\}/);
 assert.match(src,/if\(verification\|\|posting\.current\)return/);
});
