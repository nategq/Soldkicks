import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseRehearsalStreamIdentity,readRehearsalChat,rehearsalMediaRequest} from '../src/lib/soldkicks-auction-rehearsal-media.mjs';

const video={state:'ready',apiKey:'test_public'.replace('_',''),token:'test.jwt.input',callType:'livestream',
  callId:rehearsalMediaRequest.roomId,userId:'10000000-0000-4000-8000-000000000001',canPublish:true};
test('video only accepts exact dedicated precreated call and correct publish role',()=>{
  assert.equal(parseRehearsalStreamIdentity(video,'host')?.canPublish,true);
  assert.equal(parseRehearsalStreamIdentity(video,'viewer'),null);
  assert.equal(parseRehearsalStreamIdentity({...video,canPublish:false},'viewer')?.canPublish,false);
  assert.equal(parseRehearsalStreamIdentity({...video,callType:'default'},'host'),null);
  assert.equal(parseRehearsalStreamIdentity({...video,callId:video.userId},'host'),null);
});
test('private chat uses role labels only and drops identity and sensitive extra fields',()=>{
  const sample={id:1,role:'buyer-1',text:'Test message',createdAt:'2026-12-08T00:00:00Z',email:'hidden@example.invalid'};
  assert.deepEqual(readRehearsalChat({messages:[sample]}),[{id:'1',role:'buyer-1',text:'Test message'}]);
  assert.equal(readRehearsalChat({messages:[sample,sample]}),null);
  assert.equal(readRehearsalChat({messages:[{...sample,role:'admin'}]}),null);
  assert.equal(readRehearsalChat({messages:[{...sample,text:'A'.repeat(301)}]}),null);
});
test('rehearsal UI uses dedicated endpoints, no public fallback or client-side call creation',()=>{
  const source=name=>readFileSync(new URL('../src/components/AuctionRehearsal'+name+'.tsx',import.meta.url),'utf8');
  assert.match(source('Video'),/call\.join\(\{create:false\}\)/);
  assert.match(source('Video'),/if\(first\.canPublish\).*call\.camera\.enable/);
  assert.match(source('Video'),/notify:false/);
  assert.match(source('Room'),/<AuctionRehearsalVideo role=\{role\}\/>/);
  assert.match(source('Room'),/<AuctionRehearsalChat\/>/);
  for(const s of [source('Room'),source('Video'),source('Chat')])
    assert.doesNotMatch(s,/browserDb|\/api\/stream-token|live_chat|BroadcastContext|getOrCreate/);
});
