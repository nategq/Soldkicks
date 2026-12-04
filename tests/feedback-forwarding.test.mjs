import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {test} from 'node:test';
import {POST} from '../src/app/api/webhooks/resend/route.ts';

test('Resend feedback forwarding and support routing', async (t) => {
  const secret=Buffer.from('mock-webhook-key');
  process.env.RESEND_WEBHOOK_SECRET='whsec_'+secret.toString('base64');
  process.env.RESEND_API_KEY='mock-send';
  process.env.RESEND_RECEIVING_API_KEY='mock-receive';
  process.env.RESEND_FROM_EMAIL='SoldKicks <support@soldkicks.com>';
  const id='fbb249db-ed8d-494c-a03d-8b4faca4e5a3';
  const feedback='feedback@soldkicks.com';
  const support='support@soldkicks.com';
  async function event(to, valid=true){
    const timestamp=String(Math.floor(Date.now()/1000));
    const body=JSON.stringify({type:'email.received',data:{email_id:id,to}});
    const signature=createHmac('sha256',secret).update('test-event.'+timestamp+'.'+body).digest('base64');
    return POST(new Request('https://soldkicks.com/api/webhooks/resend',{
      method:'POST',body,headers:{'svix-id':'test-event','svix-timestamp':timestamp,'svix-signature':'v1,'+(valid?signature:'invalid')},
    }));
  }
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    calls.push({url,init});
    return url.endsWith(id)
      ? Response.json({from:'Customer <buyer@example.com>',subject:'Better dates',html:'<head><title>Hidden</title></head><p>Add filters &amp; sort.</p>'})
      : Response.json({id:'test-send'});
  });
  assert.equal((await event([feedback],false)).status,401);
  assert.deepEqual(await (await event(['other@soldkicks.com'])).json(),{ignored:true});
  assert.equal(calls.length,0);
  assert.deepEqual(await (await event(['Feedback <FEEDBACK@soldkicks.com>'])).json(),{forwarded:true});
  assert.equal(calls.length,2);
  const guess=JSON.parse(calls[1].init.body);
  assert.deepEqual(guess.to,['soldkicksofficial@gmail.com']);
  assert.equal(guess.subject,'[SoldKicks Feedback] Better dates');
  assert.equal(guess.reply_to,'buyer@example.com');
  assert.match(guess.text,/Original recipient: feedback@soldkicks.com/);
  assert.match(guess.text,/Add filters & sort\./);
  assert.doesNotMatch(guess.text,/Hidden|<p>/);
  assert.equal(calls[1].init.headers['Idempotency-Key'],'soldkicks/feedback/'+id);
  assert.deepEqual(await (await event([support,feedback])).json(),{forwarded:true});
  assert.equal(calls.length,4);
  assert.equal(JSON.parse(calls[3].init.body).subject,'Fwd: Better dates');
  assert.equal(calls[3].init.headers['Idempotency-Key'],'soldkicks/support/'+id);
});
