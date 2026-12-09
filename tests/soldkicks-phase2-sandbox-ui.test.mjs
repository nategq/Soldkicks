import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readSandboxBidControls} from '../src/lib/soldkicks-sandbox-winner-ui.mjs';

const buyer={testMode:true,payments:true,enhancedBidding:true,role:'buyer',canBid:true,
  timerMode:'anti_snipe',durationSeconds:10,incrementCents:500,yourMaxCents:5000,
  leading:true,opponentMaxCents:4500};

test('Sandbox renders the exact auction timer and the requesting buyer’s ceiling only',()=>{
 assert.deepEqual(readSandboxBidControls(buyer),{enhancedBidding:true,timerMode:'anti_snipe',
   durationSeconds:10,incrementCents:500,yourMaxCents:5000,leading:true});
 assert.equal(readSandboxBidControls({...buyer,role:'seller'}).yourMaxCents,null);
 assert.equal(readSandboxBidControls({...buyer,canBid:false}).yourMaxCents,null);
 assert.equal(readSandboxBidControls({...buyer,yourMaxCents:500.5}).yourMaxCents,null);
});

test('Sandbox cannot show new actions on unverified, wrong-mode, or legacy rounds',()=>{
 for(const fields of [{testMode:false},{payments:false},{enhancedBidding:false},{timerMode:'legacy'},{durationSeconds:11},{incrementCents:150}]){
   const view=readSandboxBidControls({...buyer,...fields});
   assert.equal(view.timerMode,null);
   assert.equal(view.yourMaxCents,null);
 }
});

test('Sandbox form sends the same enhanced prepare and bid data with stable retry',()=>{
 const src=readFileSync(new URL('../src/app/live/direct-auction-sandbox/[roomId]/room.tsx',import.meta.url),'utf8');
 assert.match(src,/phase\.enhancedBidding\?\{timerMode:mode,durationSeconds:duration,incrementCents:increment\}/);
 assert.match(src,/action:'max_bid',roundId:liveRound,bidId:crypto\.randomUUID\(\),maxCents:amount/);
 assert.match(src,/onClick=\{\(\)=>void run\(sameBid\)\}/);
 assert.match(src,/x\.readyCount!==2/);
});
