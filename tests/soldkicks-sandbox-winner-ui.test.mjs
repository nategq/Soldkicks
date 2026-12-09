import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readSandboxWinnerChallenge,sandboxWinnerSeat,sandboxWinnerAuthenticationEndpoint} from '../src/lib/soldkicks-sandbox-winner-ui.mjs';
const room='00000000-0000-4000-8000-000000000011',round='00000000-0000-4000-8000-000000000012';
const active={role:'buyer',state:'settling',testMode:true,payments:true,roomId:room,roundId:round};

test('Sandbox room only mounts winner lookup for its exact settling test buyer seat',()=>{
 assert.deepEqual(sandboxWinnerSeat(active,room),{roomId:room,roundId:round});
 for(const patch of [{role:'seller'},{state:'open'},{state:'paid'},{testMode:false},{payments:false},{roomId:round},{roundId:'bad'}])
  assert.equal(sandboxWinnerSeat({...active,...patch},room),null);
});

test('only complete Sandbox start response is passed to the payment SDK',()=>{
 const material={clientSecret:'pi_ExactRoundFixture_secret_Test123456',publishableKey:'pk_test_'+'z'.repeat(16),stripeAccount:'acct_TestFixture'};
 const result={state:'authentication_required',...material};
 assert.deepEqual(readSandboxWinnerChallenge(result),material);
 for(const payload of [{state:'authentication_required'},{...result,publishableKey:'pk_live_'+'z'.repeat(16)},
   {...result,clientSecret:'seti_WrongIntent_secret_Test123456'},{...result,secret:'extra'},{...result,state:'awaiting_confirmation'}])
   assert.equal(readSandboxWinnerChallenge(payload),null);
});

test('room mounts the sandbox variant using the isolated same-origin endpoint',async()=>{
 const app=await readFile(new URL('../src/app/live/direct-auction-sandbox/[roomId]/room.tsx',import.meta.url),'utf8');
 assert.match(app,/winnerSeat=sandboxWinnerSeat\(x,initial\.roomId\)/);
 assert.match(app,/winnerSeat&&<DirectAuctionWinnerAuthentication \{\.\.\.winnerSeat\} sandbox/);
 assert.equal(sandboxWinnerAuthenticationEndpoint,'/api/live/direct-auction-sandbox/winner-auth');
 const component=await readFile(new URL('../src/components/DirectAuctionWinnerAuthentication.tsx',import.meta.url),'utf8');
 assert.match(component,/endpoint=sandbox\?sandboxWinnerAuthenticationEndpoint:multiSeller\?multiSellerLiveWinnerEndpoint:productionEndpoint/);
 assert.match(component,/credentials:'same-origin',cache:'no-store'/);
 assert.doesNotMatch(component,/localStorage|sessionStorage|console\./);
});
