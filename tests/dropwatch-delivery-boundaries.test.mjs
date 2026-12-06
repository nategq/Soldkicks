import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {registerHooks} from 'node:module';
import test from 'node:test';

const noticeId='3a5b6655-8117-4fc6-86b3-2097e1185720';
const recipientId='df701b75-8218-4fad-8f6a-c5b047ab85a1';
const releaseId='09fd90a5-d840-4980-a369-69b3dc5ace96';
const destinationId='8d9f27f0-26d9-44e7-b26d-9ac56d64c021';
const recipient='dropwatch-fixture@example.invalid';
const endpoint='https://fixture.app.n8n.cloud/webhook/no-send';
const secret='fixture-dropwatch-mail-secret-non-production';
const token='Bearer '+createHmac('sha256',secret).update('dropwatch-email-cron:v1').digest('hex');
const launch={release_date:'2026-12-12',release_at:'2026-12-12T17:00:00.000Z'};
const copy={brand:'Nike',model_name:'Fixture Shoe',style_code_sku:'FIXTURE-001',...launch};
const state={};

const wire=source=>'data:text/javascript,'+encodeURIComponent(source);
const hook=registerHooks({resolve(name,ctx,next){
  if(name==='server-only')return {shortCircuit:true,url:wire('export {};')};
  if(name==='@/lib/server')return {shortCircuit:true,url:wire('export const admin=()=>globalThis[Symbol.for("soldkicks.dropwatch.boundary-db")]();')};
  if(name==='@/lib/dropwatch-email')return {shortCircuit:true,url:new URL('../src/lib/dropwatch-email.ts',import.meta.url).href};
  if(name==='@/lib/email')return {shortCircuit:true,url:wire('export const processOrderNoticeRetries=async()=>{};')};
  if(name==='@/lib/marketplace-event-worker')return {shortCircuit:true,url:wire('export const processMarketplaceEvents=async()=>{};')};
  if(name==='@/lib/market')return {shortCircuit:true,url:wire('export const dollars=cents=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);')};
  if(name==='@/lib/dropwatch-retail-links')return {shortCircuit:true,url:wire('export const releaseRetailLinks=()=>[]; export const releaseLocalStoreLinks=()=>[];')};
  return next(name,ctx);
}});
let mail,social;
try{
  ({POST:mail}=await import('../src/app/api/cron/dropwatch-email/route.ts'));
  social=await import('../src/lib/dropwatch-social.ts');
}finally{hook.deregister();}

function fixture(t,mode='production'){
  const env={VERCEL_ENV:mode,SUPABASE_SERVICE_ROLE_KEY:'fixture-no-service-access',DROPWATCH_EMAIL_SECRET:secret,
    RESEND_API_KEY:'fixture-no-resend-access',RESEND_FROM_EMAIL:'Fixture <sender@example.invalid>'};
  const old=Object.fromEntries(Object.keys(env).map(name=>[name,process.env[name]]));
  Object.assign(process.env,env);
  Object.assign(state,{requests:[],claims:[],updates:[],http:202,active:true,destination:endpoint,hidden:false,
    kind:'hour-before',release:{id:releaseId,...copy,colorway:'Demo',status:'confirmed',featured:false,image_path:null,retail_price_cents:22500}});
  const fakeDbKey=Symbol.for('soldkicks.dropwatch.boundary-db');
  globalThis[fakeDbKey]=()=>({
    rpc(name){
      state.claims.push(name);
      if(name==='dropwatch_claim_email_alerts')return {abortSignal:async()=>({data:[
        {job_id:noticeId,subscription_id:recipientId,kind:state.kind,email:recipient,zip:'11201',release_id:releaseId,source_url:'https://sneaker-news-fixture.example.invalid/',...copy},
      ],error:null})};
      if(name==='dropwatch_social_claim')return Promise.resolve({data:[{
        id:noticeId,release_id:releaseId,destination_version:destinationId,kind:'published',attempts:1,
      }],error:null});
      throw Error('Unexpected RPC: '+name);
    },
    from(table){
      const filters=[];
      const query={
        eq(name,value){filters.push([name,value]);return query;},
        select(){return query;},
        is(name,value){filters.push([name,value]);return query;},
        not(...terms){filters.push(terms);return query;},
        abortSignal(){if(query.record)return Promise.resolve({error:null});return query;},
        async maybeSingle(){
          if(table==='dropwatch_email_subscriptions')return {data:state.active?{id:recipientId}:null};
          if(table==='releases')return {data:state.hidden?null:state.release,error:null};
          if(table==='dropwatch_social_settings'){
            assert.ok(filters.some(([name,value])=>name==='destination_version'&&value===destinationId));
            return {data:state.destination?{webhook_url:state.destination}:null,error:null};
          }
          throw Error('Unexpected table read: '+table);
        },
        update(values){query.record=true;state.updates.push({table,values,filters});return query;},
        then(resolve){resolve({error:null});},
      };
      return query;
    },
    storage:{from(){return {getPublicUrl(path){return {data:{publicUrl:'https://fixture.example.invalid/approved/'+path}};}};}},
  });
  t.mock.method(globalThis,'fetch',async(input,opts)=>{
    const url=String(input);
    assert.ok([endpoint,'https://api.resend.com/emails'].includes(url),'Only intercepted fixture addresses may be used');
    state.requests.push({url,opts,body:JSON.parse(opts.body)});
    return new Response(null,{status:state.http});
  });
  t.after(()=>{
    delete globalThis[fakeDbKey];
    for(const [name,value] of Object.entries(old))if(value===undefined)delete process.env[name];else process.env[name]=value;
  });
}

const request=value=>new Request('https://fixture.example.invalid/api/cron/dropwatch-email',{method:'POST',headers:{authorization:value}});

test('Preview never claims or transmits email or social jobs, even with populated fixture settings',async t=>{
  fixture(t,'preview');
  assert.equal((await mail(request(token))).status,401);
  await social.dispatchDropwatchSocial();
  assert.deepEqual(state.claims,[]);
  assert.deepEqual(state.requests,[]);
});

test('the email worker rejects bad authorization and rechecks consent and current release before sending',async t=>{
  fixture(t);
  assert.equal((await mail(request('Bearer bad'))).status,401);
  assert.deepEqual(state.claims,[]);
  state.active=false;
  assert.deepEqual(await (await mail(request(token))).json(),{claimed:1,accepted:0});
  state.active=true;
  state.release.release_at='2026-12-12T20:00:00.000Z';
  assert.deepEqual(await (await mail(request(token))).json(),{claimed:1,accepted:0});
  assert.deepEqual(state.requests,[]);
  assert.deepEqual(state.updates,[]);
});

test('a refused email is not marked sent; an accepted fixture gets the same retry key and one recipient',async t=>{
  fixture(t);
  state.http=429;
  assert.deepEqual(await (await mail(request(token))).json(),{claimed:1,accepted:0});
  assert.deepEqual(state.updates,[]);
  state.http=202;
  assert.deepEqual(await (await mail(request(token))).json(),{claimed:1,accepted:1});
  assert.equal(state.requests.length,2);
  for(const {opts,body} of state.requests){
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers['Idempotency-Key'],'dropwatch-alert-'+noticeId);
    assert.deepEqual(body.to,[recipient]);
    assert.match(body.headers['List-Unsubscribe'],/https:\/\/soldkicks\.com\/releases\/email/);
  }
  assert.equal(state.updates[0].table,'dropwatch_email_jobs');
  assert.deepEqual(state.updates[0].filters,[['id',noticeId]]);
});

test('all three timed reminders direct shoppers to SoldKicks, not source links or ZIP maps',async t=>{
  fixture(t);
  for(const [kind,subject] of [['day-before','Upcoming in about 24 hours: '],['hour-before','Upcoming in about an hour: '],['launch-day','Dropping now: ']]){
    state.kind=kind;
    assert.deepEqual(await (await mail(request(token))).json(),{claimed:1,accepted:1});
    const body=state.requests.at(-1).body;
    assert.equal(body.subject,subject+'Nike Fixture Shoe');
    assert.ok(body.text.includes('View Drop on SoldKicks: https://soldkicks.com/releases/'+releaseId));
    assert.ok(body.text.indexOf('/releases/'+releaseId)<body.text.indexOf('Unsubscribe:'));
    assert.ok(body.html.includes('href="https://soldkicks.com/releases/'+releaseId+'">View Drop on SoldKicks'));
    assert.doesNotMatch(body.html,/sneaker-news-fixture|google\.com|11201/);
    assert.doesNotMatch(body.text,/sneaker-news-fixture|google\.com|11201/);
  }
});

test('social posts are not attempted for disabled, rejected-origin or unpublished targets',async t=>{
  fixture(t);
  for(const destination of [null,'https://fixture.app.n8n.cloud.example.invalid/webhook/no-send',endpoint]){
    state.destination=destination;
    state.hidden=destination===endpoint;
    await social.dispatchDropwatchSocial();
  }
  assert.deepEqual(state.requests,[]);
  assert.deepEqual(state.updates.map(row=>row.values.state),['skipped','skipped','skipped']);
});

test('social transport uses versioned, privacy-safe payloads and distinguishes retry, failure and acceptance',async t=>{
  fixture(t);
  for(const status of [429,400,202]){
    state.http=status;
    await social.dispatchDropwatchSocial();
  }
  assert.deepEqual(state.updates.map(row=>row.values.state),['pending','failed','sent']);
  assert.equal(state.requests.length,3);
  for(const {opts,body} of state.requests){
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers['Idempotency-Key'],noticeId);
    assert.equal(body.schemaVersion,1);
    assert.equal(body.eventId,noticeId);
    assert.equal(body.release.imageUrl,null);
    assert.equal(body.release.releaseUrl,'https://soldkicks.com/releases/'+releaseId);
    assert.equal(body.captions.instagram,body.captions.facebook);
    assert.match(body.captions.x,/DropWatch/);
    assert.doesNotMatch(JSON.stringify(body),/image_path|dropwatch-fixture@example|destination_version/);
  }
});
