import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {soldKicksTransactionalSender} from '../src/lib/soldkicks-transactional-sender.mjs';
import {sendDropWatchEmail} from '../src/lib/dropwatch-email.ts';

const expected={from:'SoldKicks <support@soldkicks.com>',reply_to:'support@soldkicks.com'};
const code=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('only the approved mailbox can send app notices; old alias and personalized From fail closed',()=>{
  for(const input of ['support@soldkicks.com','  Withdrawn display name <SUPPORT@SOLDKICKS.COM>  '])
    assert.deepEqual(soldKicksTransactionalSender(input),expected);
  for(const input of [undefined,'', 'Fixture <example@gmail.com>','alerts@soldkicks.com','support@soldkicks.com.example',
   'Other <support@soldkicks.com>, example@gmail.com','support@soldkicks.com\r\nBcc: other@example.invalid'])
    assert.equal(soldKicksTransactionalSender(input),null);
});

test('DropWatch transport sets exact brand headers and fail-closes before fetch; subscriber unsubscribe is preserved',async t=>{
  const env={VERCEL_ENV:'production',RESEND_API_KEY:'mock-only',DROPWATCH_EMAIL_SECRET:'local-mock-secret-1234567890123456789',
    RESEND_FROM_EMAIL:'SoldKicks <support@soldkicks.com>'};
  const original=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  t.after(()=>{for(const [key,value] of Object.entries(original))if(value===undefined)delete process.env[key];else process.env[key]=value;});
  const calls=[];
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,JSON.parse(options.body)]);
    return new Response(null,{status:202});
  });
  const input={to:'fixture@example.invalid',subject:'Fixture',text:'Fixture',idempotency:'local-only',unsubscribe:'https://soldkicks.com/releases/alerts'};
  assert.equal(await sendDropWatchEmail(input),true);
  assert.deepEqual(calls,[['https://api.resend.com/emails',{...expected,to:['fixture@example.invalid'],subject:'Fixture',text:'Fixture',
    headers:{'List-Unsubscribe':'<https://soldkicks.com/releases/alerts>'}}]]);
  process.env.RESEND_FROM_EMAIL='personal@example.invalid';
  assert.equal(await sendDropWatchEmail(input),false);
  assert.equal(calls.length,1);
});

test('receipt/order/shipping and seller-status callers pass through the constrained shared transport; provider auth and member mail remain separate',()=>{
  const transport=code('src/lib/marketplace-notifications.ts');
  const order=code('src/lib/email.ts');
  const seller=code('src/lib/seller-ready-email.ts');
  assert.match(transport,/!key\|\|!sender/);
  assert.match(transport,/JSON.stringify\(\{\.\.\.content,\.\.\.sender,to:\[email\]\}\)/);
  assert.match(order,/buyer-order-shipped/);
  assert.match(order,/buyerReceiptNoticeLink\(data,jobCreatedAt\)/);
  assert.match(order,/seller-new-sale/);
  assert.match(seller,/if \(!key \|\| !sender\)/);
  assert.match(seller,/\.\.\.sender,\s*to:\[user.email\]/);
  assert.doesNotMatch(code('src/app/login/LoginForm.tsx'),/soldKicksTransactionalSender|RESEND_FROM_EMAIL/);
  assert.match(code('src/app/api/mail/route.ts'),/reply_to:from/);
});
