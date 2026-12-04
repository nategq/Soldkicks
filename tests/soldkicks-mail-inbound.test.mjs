import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {test} from 'node:test';
import {POST} from '../src/app/api/webhooks/resend/route.ts';

test('SoldKicks Mail signed inbound routing',async t=>{
  const url='https://mock.supabase.co';
  const one='11111111-1111-4111-8111-111111111111',two='22222222-2222-4222-8222-222222222222';
  const provider='fbb249db-ed8d-494c-a03d-8b4faca4e5a3';
  const key=Buffer.from('mock-webhook-key');
  process.env.RESEND_WEBHOOK_SECRET='whsec_'+key.toString('base64');
  process.env.RESEND_API_KEY='test-send';
  process.env.RESEND_RECEIVING_API_KEY='test-read';
  process.env.RESEND_FROM_EMAIL='SoldKicks <support@soldkicks.com>';
  process.env.NEXT_PUBLIC_SUPABASE_URL=url;
  process.env.SUPABASE_SERVICE_ROLE_KEY='test-database';
  const request=async (data,valid=true)=>{
    const stamp=String(Math.floor(Date.now()/1000));
    const body=JSON.stringify({type:'email.received',data:{email_id:provider,message_id:'<fixture@example.com>',...data}});
    const signed=createHmac('sha256',key).update('test-event.'+stamp+'.'+body).digest('base64');
    return POST(new Request('https://soldkicks.com/api/webhooks/resend',{
      method:'POST',body,headers:{'svix-id':'test-event','svix-timestamp':stamp,'svix-signature':'v1,'+(valid?signed:'wrong')},
    }));
  };
  let calls=[],caseName='';
  t.mock.method(globalThis,'fetch',async(path,init)=>{
    calls.push({path,init});
    if(path.startsWith(url+'/rest/v1/soldkicks_mailboxes?')){
      const search=new URL(path).searchParams;
      assert.equal(search.get('suspended_at'),'is.null');
      const query=search.get('handle');
      return Response.json(query?.includes('john79')?[
        {user_id:one,handle:'john79',forward_enabled:true},
        ...(query.includes('taylor2')?[{user_id:two,handle:'taylor2',forward_enabled:false}]:[]),
      ]:[]);
    }
    if(path.startsWith('https://api.resend.com/emails/receiving/')){
      return Response.json({from:caseName==='company'?'SoldKicks <support@soldkicks.com>':caseName==='member'?'Seller <taylor2@soldkicks.com>':'An account <origin@example.com>',subject:'Sneaker news',
        html:'<head><title>hidden</title></head><p>A &amp; B</p><script>alert(1)</script>',
        headers:caseName==='auto'?{'Auto-Submitted':'auto-replied'}:{}});
    }
    if(path.startsWith(url+'/rest/v1/soldkicks_mail_messages?')){
      assert.equal(init.headers.Prefer,'resolution=ignore-duplicates,return=minimal');
      return caseName==='storage-quota'?Response.json({code:'P0001',message:'soldkicks_mail_inbound_quota'},{status:400})
        :new Response(null,{status:201});
    }
    if(path===url+'/auth/v1/admin/users/'+one){
      return Response.json({email:caseName==='loop'?'loop@soldkicks.com':'personal@example.com',
        email_confirmed_at:caseName==='unverified'?null:'2026-12-04T12:00:00Z'});
    }
    if(path===url+'/rest/v1/rpc/soldkicks_mail_reserve_send')return Response.json(caseName!=='send-quota');
    if(path==='https://api.resend.com/emails')return Response.json({id:'outbound'});
    throw new Error('unexpected mocked path');
  });
  assert.equal((await request({to:['john79@soldkicks.com']},false)).status,401);
  assert.equal(calls.length,0);
  assert.deepEqual(await (await request({to:['outside@example.com','something@soldkicks.com']})).json(),{ignored:true});
  assert.equal(calls.length,1);

  calls=[];
  assert.deepEqual(await (await request({to:['John <JOHN79@soldkicks.com>'],bcc:['taylor2@soldkicks.com']})).json(),{stored:true});
  const received=calls.filter(x=>x.path.includes('/soldkicks_mail_messages?')).map(x=>JSON.parse(x.init.body));
  assert.equal(received.length,2);
  assert.deepEqual(received.map(x=>[x.user_id,x.recipient]),[[one,'john79@soldkicks.com'],[two,'taylor2@soldkicks.com']]);
  for(const mail of received){
    assert.equal(mail.direction,'inbound');
    assert.equal(mail.provider_id,provider);
    assert.equal(mail.internet_message_id,'<fixture@example.com>');
    assert.equal(mail.body,'A & B');
    assert.equal(mail.sender,'origin@example.com');
    assert.equal(Object.hasOwn(mail,'to'),false);
  }
  const reservation=calls.find(x=>x.path.includes('/rpc/'));
  assert.deepEqual(JSON.parse(reservation.init.body),{p_user:one,p_kind:'forward',p_key:provider+'-'+one});
  const outbound=calls.find(x=>x.path==='https://api.resend.com/emails');
  assert.equal(outbound.init.headers['Idempotency-Key'],'soldkicks/mail-forward/'+provider+'-'+one);
  assert.deepEqual(JSON.parse(outbound.init.body).to,['personal@example.com']);
  assert.doesNotMatch(JSON.parse(outbound.init.body).text,/taylor2|script/);

  caseName='member';calls=[];
  assert.deepEqual(await (await request({to:['john79@soldkicks.com']})).json(),{stored:true});
  const memberForward=calls.find(x=>x.path==='https://api.resend.com/emails');
  assert.deepEqual(JSON.parse(memberForward.init.body).to,['personal@example.com']);
  assert.equal(JSON.parse(memberForward.init.body).reply_to,'taylor2@soldkicks.com');
  assert.equal(JSON.parse(memberForward.init.body).headers['Auto-Submitted'],'auto-forwarded');

  for(const scenario of ['loop','unverified','auto','send-quota','storage-quota','company']){
    caseName=scenario;calls=[];
    assert.equal((await request({to:['john79@soldkicks.com']})).status,200);
    assert.ok(calls.some(x=>x.path.includes('/soldkicks_mail_messages?')));
    assert.ok(calls.every(x=>x.path!=='https://api.resend.com/emails'));
  }
  caseName='';calls=[];
  assert.deepEqual(await (await request({to:['support@soldkicks.com','feedback@soldkicks.com','john79@soldkicks.com']})).json(),{forwarded:true});
  assert.ok(calls.some(x=>x.path.includes('/soldkicks_mail_messages?')));
  assert.ok(calls.some(x=>x.path==='https://api.resend.com/emails'&&JSON.parse(x.init.body).to[0]==='soldkicksofficial@gmail.com'));
  process.env.SOLDKICKS_MAIL_PAUSED='true';calls=[];
  assert.deepEqual(await (await request({to:['feedback@soldkicks.com','john79@soldkicks.com']})).json(),{forwarded:true});
  assert.ok(calls.every(x=>!x.path.includes('/soldkicks_mail_')));
  const pausedOut=calls.filter(x=>x.path==='https://api.resend.com/emails');
  assert.equal(pausedOut.length,1);
  assert.equal(JSON.parse(pausedOut[0].init.body).subject,'[SoldKicks Feedback] Sneaker news');
});
