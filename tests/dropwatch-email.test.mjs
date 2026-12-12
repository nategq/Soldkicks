import assert from 'node:assert/strict';
import test from 'node:test';
import {emailLink,renderDropWatchConfirmation,renderDropWatchReminder,validEmailLink,emailRequesterKey,emailAlertsConfigured,emailCronAuthorized,sendDropWatchEmail} from '../src/lib/dropwatch-email.ts';
const secret='fixture-key-not-production-123456789';
function stubEnv(t,env){
  const before={...process.env};
  Object.assign(process.env,env);
  t.after(()=>{for(const name of Object.keys(env)) if(before[name]===undefined)delete process.env[name];else process.env[name]=before[name];});
}

test('links are expiring, action-bound and do not reveal the email or ZIP',t=>{
  stubEnv(t,{VERCEL_ENV:'production',DROPWATCH_EMAIL_SECRET:secret});
  const id='d3ac0acc-336a-45f8-b050-6d5e43db5f4b';
  const issued=1780000000;
  const url=new URL(emailLink('confirm',id,issued));
  const token=url.searchParams.get('token');
  assert.equal(url.origin,'https://soldkicks.com');
  assert.equal(validEmailLink('confirm',id,token,issued+2),true);
  assert.equal(validEmailLink('confirm',id,token,issued+86401),false);
  assert.equal(validEmailLink('unsubscribe',id,token),false);
  assert.equal(validEmailLink('unsubscribe',id,new URL(emailLink('unsubscribe',id)).searchParams.get('token')),true);
  assert.match(emailRequesterKey('203.0.113.10'),/^[a-f0-9]{64}$/);
});

test('Preview cannot transmit release email or accept confirmation even with fixture credentials',async t=>{
  stubEnv(t,{VERCEL_ENV:'preview',DROPWATCH_EMAIL_SECRET:secret,RESEND_API_KEY:'test',RESEND_FROM_EMAIL:'SoldKicks <support@soldkicks.com>'});
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>{throw Error('Unexpected outbound request');});
  assert.equal(emailAlertsConfigured(),false);
  assert.equal(emailCronAuthorized('Bearer x'),false);
  const id='d3ac0acc-336a-45f8-b050-6d5e43db5f4b';
  const token=new URL(emailLink('unsubscribe',id)).searchParams.get('token');
  assert.equal(validEmailLink('unsubscribe',id,token),false);
  assert.equal(await sendDropWatchEmail({to:'qa@example.invalid',subject:'Fixture',text:'Not sent',idempotency:'test'}),false);
  assert.equal(fetchMock.mock.callCount(),0);
});

test('controlled transport exercise passes the one recipient, retry key and unsubscribe header',async t=>{
  stubEnv(t,{VERCEL_ENV:'production',DROPWATCH_EMAIL_SECRET:secret,RESEND_API_KEY:'test',RESEND_FROM_EMAIL:'SoldKicks <support@soldkicks.com>'});
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:202}));
  const unsubscribe=emailLink('unsubscribe','d3ac0acc-336a-45f8-b050-6d5e43db5f4b');
  assert.equal(await sendDropWatchEmail({to:'qa@example.invalid',subject:'Fixture',text:'Transport intercepted',idempotency:'dropwatch-alert-fixture',unsubscribe}),true);
  const [url,opts]=fetchMock.mock.calls[0].arguments;
  assert.equal(url,'https://api.resend.com/emails');
  assert.equal(opts.headers['Idempotency-Key'],'dropwatch-alert-fixture');
  assert.equal(opts.redirect,'error');
  const parsed=JSON.parse(opts.body);
  assert.deepEqual(parsed.to,['qa@example.invalid']);
  assert.equal(parsed.headers['List-Unsubscribe'],'<'+unsubscribe+'>');
  assert.equal(fetchMock.mock.callCount(),1);
});

test('branded DropWatch confirmation retains the exact expiring URL in HTML and plain text',t=>{
  stubEnv(t,{VERCEL_ENV:'production',DROPWATCH_EMAIL_SECRET:secret});
  const id='d3ac0acc-336a-45f8-b050-6d5e43db5f4b';
  const signed=emailLink('confirm',id,1780000000);
  const message=renderDropWatchConfirmation(signed);
  assert.match(message.html,/soldkicks-email-logo\.png/);
  assert.match(message.html,/bgcolor="#f58426"/);
  assert.match(message.html,/mailto:support@soldkicks\.com/);
  assert.ok(message.html.includes(signed.replaceAll('&','&amp;')));
  assert.ok(message.text.includes(signed));
  assert.match(message.text,/expires in 24 hours/);
  assert.equal(renderDropWatchConfirmation(signed.replace('soldkicks.com','example.invalid')),null);
  assert.equal(renderDropWatchConfirmation(emailLink('unsubscribe',id)),null);
});

test('DropWatch reminder renders escaped sneaker facts and unchanged signed unsubscribe',t=>{
  stubEnv(t,{VERCEL_ENV:'production',DROPWATCH_EMAIL_SECRET:secret});
  const id='d3ac0acc-336a-45f8-b050-6d5e43db5f4b';
  const unsubscribe=emailLink('unsubscribe',id);
  const mail=renderDropWatchReminder({subject:'Dropping now: Fixture',releaseId:id,shoe:'Fixture <b>&</b>',
    timing:'Launch: 10:00 a.m. ET',msrp:'U.S. MSRP: $150',unsubscribe});
  assert.match(mail.html,/Fixture &lt;b&gt;&amp;&lt;\/b&gt;/);
  assert.match(mail.html,/bgcolor="#f58426"/);
  assert.ok(mail.html.includes('href="https://soldkicks.com/releases/'+id+'"'));
  assert.ok(mail.html.includes(unsubscribe.replaceAll('&','&amp;')));
  assert.ok(mail.text.includes(unsubscribe));
  assert.doesNotMatch(JSON.stringify(mail),/SANDBOX QA|Private test|vercel\.app/i);
});
