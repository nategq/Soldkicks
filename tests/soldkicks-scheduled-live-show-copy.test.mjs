import test from 'node:test';
import assert from 'node:assert/strict';
import {showLiveNotice} from '../src/lib/scheduled-live-show-copy.mjs';
import {renderSoldKicksTransactionalEmail} from '../src/lib/soldkicks-transactional-email.mjs';

const id='11111111-1111-4111-8111-111111111111';
const job={show_id:id,buyer_id:'22222222-2222-4222-8222-222222222222',
  room_id:'33333333-3333-4333-8333-333333333333',title:'Kicks <img />'};
test('scheduled show uses stable per-show identity, branded escaping, and a settings link',()=>{
  const notice=showLiveNotice(job);
  assert.equal(notice.eventId,id);
  assert.equal(notice.kind,'scheduled-show-live');
  assert.equal(notice.userId,job.buyer_id);
  assert.match(renderSoldKicksTransactionalEmail(notice).html,/Kicks &lt;img \/&gt;/);
  assert.match(renderSoldKicksTransactionalEmail(notice).text,/https:\/\/soldkicks.com\/live-shows\/alerts/);
  assert.equal(showLiveNotice({...job,room_id:'../../bad'}),null);
  assert.equal(showLiveNotice({...job,title:'first\nsecond'}),null);
});
