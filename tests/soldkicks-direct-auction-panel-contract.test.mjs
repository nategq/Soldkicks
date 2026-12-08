import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {directAuctionPanelAvailable} from '../src/lib/soldkicks-direct-auction-panel-availability.ts';
import {auctionMillisecondsLeft,directAuctionViewRequest,makeDirectAuctionBid,readDirectAuctionView} from '../src/lib/soldkicks-direct-auction-panel-contract.mjs';

const base='12345678-1234-1234-1234-00000000000';
const roomId=base+'1',roundId=base+'2',otherRoom=base+'3',newRound=base+'4',bidId=base+'5';
const raw={roomId,roundId,state:'open',serverNow:'2026-12-08T12:00:05Z',
  startsAt:'2026-12-08T12:00:00Z',endsAt:'2026-12-08T12:00:30Z',nextCents:1000,
  readyToBid:true,canBid:true,secretKey:'not a real key',workerId:'hidden'};
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('round projection rejects wrong room or unsafe data and exposes no worker or provider identifiers',()=>{
  assert.equal(directAuctionViewRequest(roomId),'/api/live/direct-auction?roomId='+roomId);
  assert.equal(directAuctionViewRequest('https://example.com'),null);
  assert.equal(readDirectAuctionView(raw,otherRoom),null);
  for(const bad of [{roundId:'arbitrary'}, {serverNow:'unknown'}, {endsAt:raw.startsAt},
    {state:'other'}, {nextCents:50.2}, {canBid:'true'}, {readyToBid:'true'}])
    assert.equal(readDirectAuctionView({...raw,...bad},roomId),null);
  const view=readDirectAuctionView(raw,roomId);
  assert.equal(view.workerId,undefined);
  assert.equal(view.secretKey,undefined);
  assert.equal(auctionMillisecondsLeft(view,9000),16000);
  assert.equal(auctionMillisecondsLeft(view,30000),0);
});
test('ready buyer can bid on exact open round only, and safe retry preserves the bid ID',()=>{
  const v=readDirectAuctionView(raw,roomId);
  const bid=makeDirectAuctionBid(v,0,1000,null,()=>bidId);
  assert.deepEqual(bid,{roomId,roundId,bidId,amountCents:1000});
  assert.deepEqual(makeDirectAuctionBid(v,3500,1000,bid,()=>assert.fail('created a duplicate retry ID')),bid);
  assert.equal(makeDirectAuctionBid({...v,roundId:newRound},50,1000,bid,()=>base+'6').roundId,newRound);
  assert.equal(makeDirectAuctionBid(v,0,1000,null,()=>'/provider'),null);
  assert.equal(makeDirectAuctionBid(v,26000,1000,bid),null);
  assert.equal(makeDirectAuctionBid(v,0,999,bid),null);
  assert.equal(makeDirectAuctionBid({...v,state:'preparing'},0,1000,bid),null);
  assert.equal(makeDirectAuctionBid({...v,canBid:false},0,1000,bid),null);
  assert.equal(makeDirectAuctionBid({...v,readyToBid:false},0,1000,bid),null);
  assert.equal(makeDirectAuctionBid({...v,start:v.clock+10000},0,1000,bid),null);
});
test('the Studio/viewer gate uses scoped server access, and the browser contains no scheduler/credential call',()=>{
  assert.equal(directAuctionPanelAvailable(),false);
  const panel=source('src/components/DirectAuctionPanel.tsx');
  assert.doesNotMatch(panel,/auction-worker|room_tick|['"]authorization['"]|bearer|token/i);
  assert.match(panel,/role==='viewer'/);
  for(const page of ['src/app/sell/studio/page.tsx','src/app/live/[streamId]/page.tsx'])
    assert.match(source(page),/hostedAuctionPreviewPanelAvailable\(/);
});

test('buyer card setup is not combined readiness and viewer projection never carries addresses',()=>{
  const x=readDirectAuctionView({...raw,state:'preparing',cardReady:true,readyToBid:false,readyCount:1,
    address:{line1:'private'},buyerEmail:'private'},roomId);
  assert.equal(x.cardReady,true);
  assert.equal(x.readyToBid,false);
  assert.equal(x.readyCount,1);
  assert.equal(x.address,undefined);
  assert.equal(x.buyerEmail,undefined);
  const panel=source('src/components/DirectAuctionPanel.tsx');
  assert.match(panel,/action:'shipping'/);
  assert.match(panel,/\(view.readyCount\?\?0\)<requiredCount/);
  assert.match(panel,/Confirm shipping address/);
});
