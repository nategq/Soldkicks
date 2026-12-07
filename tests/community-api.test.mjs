import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const primaryHost='https://soldkicks-community-preview.vercel.app';
const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
const listing='22222222-2222-4222-8222-222222222222';
const sender='33333333-3333-4333-8333-333333333333';
const signed={id:sender,email:'member@soldkicks-sandbox.invalid',email_confirmed_at:'2026-12-05'};
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-community-preview',NEXT_PUBLIC_SUPABASE_URL:sandbox,NEXT_PUBLIC_SUPABASE_ANON_KEY:'placeholder',SOLDKICKS_COMMUNITY_PREVIEW:'enabled'};
const state={};
const services={
  RequestError:class RequestError extends Error{constructor(msg,status=400){super(msg);this.status=status;}},
  validRequestOrigin:r=>r.headers.get('origin')===primaryHost,
  db:async()=>{
    state.dbCalls++;
    return {
      auth:{getUser:async()=>({data:{user:state.user}})},
      rpc:(name,args)=>{
        state.rpc.push({name,args});
        if(name==='my_marketplace_profile')return {maybeSingle:async()=>({data:{seller_verified:state.seller}})};
        if(name==='community_messages')return Promise.resolve({data:state.messages,error:state.error});
        if(name==='community_available_listing_ids')return Promise.resolve({data:state.listings.map(l=>l.id),error:state.error});
        if(name==='community_act')return Promise.resolve({data:1,error:state.error});
        throw new Error('unexpected RPC '+name);
      },
      from:table=>{
        assert.equal(table,'sneaker_listings');
        const chain={select:v=>{state.columns=v;return chain;},eq:(k,v)=>{state.filters[k]=v;return chain;},
          is:()=>chain,or:()=>chain,in:(k,v)=>{state.lookup=[k,v];return chain;},
          overrideTypes:async()=>({data:state.listings})};
        return chain;
      },
    };
  },
  admin:()=>{
    state.adminCalls++;
    return {rpc:async(name,args)=>{state.rpc.push({name,args});return {data:name==='community_moderate'?true:state.reports};}};
  },
};
globalThis.__soldkicksCommunityRouteTest=services;
registerHooks({resolve(specifier,context,next){
  if(specifier==='server-only')return {url:'data:text/javascript,export {}',shortCircuit:true};
  if(specifier==='@/lib/server'||(specifier==='./server'&&context.parentURL?.endsWith('/community-server.ts')))
    return {url:'data:text/javascript,'+encodeURIComponent('const api=globalThis.__soldkicksCommunityRouteTest;export const {RequestError,validRequestOrigin,db,admin}=api;'),shortCircuit:true};
  if(specifier.startsWith('@/'))return next(new URL('../src/'+specifier.slice(2)+'.ts',import.meta.url).href,context);
  if(specifier.startsWith('./')&&context.parentURL?.includes('/community-')&&!specifier.includes('.ts')&&!specifier.endsWith('.mjs'))
    return next(new URL(specifier+'.ts',context.parentURL).href,context);
  return next(specifier,context);
}});
const {GET,POST}=await import('../src/app/api/community/route.ts');
const {GET:reports,POST:moderate}=await import('../src/app/api/community/moderation/route.ts');
const get=(path='/api/community')=>new Request(primaryHost+path);
const post=(body,{origin=primaryHost,path='/api/community'}={})=>new Request(primaryHost+path,{
  method:'POST',headers:{'Content-Type':'application/json',origin},body:JSON.stringify(body),
});
function reset(){
  for(const name of [...Object.keys(env),'ADMIN_EMAIL','SUPABASE_SERVICE_ROLE_KEY','SOLDKICKS_COMMUNITY_ADMIN_ID','SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID','SOLDKICKS_COMMUNITY_PRODUCTION','NEXT_PUBLIC_APP_URL'])delete process.env[name];
  Object.assign(process.env,env);
  Object.assign(state,{user:signed,seller:false,dbCalls:0,adminCalls:0,rpc:[],messages:[],listings:[],reports:[],filters:{},error:null});
}

test('guest, cross-origin write and off-branch request fail before any community read or write',async()=>{
  reset();state.user=null;
  const guest=await GET(get());assert.equal(guest.status,401);assert.match(guest.headers.get('cache-control'),/no-store/);
  assert.deepEqual(state.rpc,[]);
  assert.equal((await POST(post({action:'send',body:'hello'},{origin:'https://external.test'}))).status,403);
  process.env.VERCEL_GIT_COMMIT_REF='other';assert.equal((await GET(get())).status,404);
  assert.equal(state.dbCalls,1);assert.equal(state.adminCalls,0);
});
test('signed-in buyer can write and react using session RPC only; contact data and giant bodies fail',async()=>{
  reset();
  assert.equal((await POST(post({action:'send',body:'@someone How are the Jordans?',replyTo:'7'}))).status,200);
  assert.equal((await POST(post({action:'react',messageId:'7',emoji:'👟',active:false}))).status,200);
  assert.equal((await POST(post({action:'send',body:'reach me at name@example.com'}))).status,400);
  assert.equal((await POST(post({action:'send',body:'x'.repeat(5200)}))).status,413);
  assert.equal(state.adminCalls,0);assert.deepEqual(state.rpc,[{name:'community_act',args:{p_action:'send',p_body:'@someone How are the Jordans?',p_message:7,p_listing:undefined}},{name:'community_act',args:{p_action:'react',p_message:7,p_emoji:'👟',p_active:false}}]);
});
test('cards project current public listing fields, reject external photo, and omit missing stock',async()=>{
  reset();
  state.messages=[{id:9,body:'pair',author_id:sender,username:'member',role:'seller',reply_to:8,listing_id:listing,created_at:'2026-12-05',reactions:{'👍':{count:1,active:true}}}];
  state.listings=[{id:listing,seller_id:sender,brand:'Nike',model_name:'Dunk',us_size:9,photo_urls:['https://unapproved.test/image.jpg'],price_cents:4100,condition:'Deadstock',private_cost:23}];
  const response=await GET(get('/api/community?limit=1'));
  assert.equal(response.status,200);const payload=await response.json();
  assert.equal(payload.nextCursor,'9');assert.equal(payload.messages[0].replyTo,'8');
  assert.equal(payload.messages[0].listing.photoUrl,null);assert.equal(payload.messages[0].listing.priceCents,4100);assert.equal(payload.messages[0].listing.available,false);
  assert.doesNotMatch(JSON.stringify(payload),/private_cost|unapproved|email|shipping|phone/);
  assert.deepEqual(payload.messages[0].myReactions,['👍']);assert.equal(state.filters.status,'active');
  state.listings=[];const depleted=await (await GET(get())).json();
  assert.equal(depleted.messages[0].listing,null);assert.equal(state.adminCalls,0);
});
test('moderation only runs for an explicitly configured confirmed administrator and server credential',async()=>{
  reset();
  const request=()=>post({action:'mute',userId:listing,durationMinutes:60,reason:'Repeated spam'},{path:'/api/community/moderation'});
  assert.equal((await reports(get('/api/community/moderation'))).status,404);
  assert.equal((await moderate(request())).status,404);
  process.env.ADMIN_EMAIL=signed.email;
  assert.equal((await moderate(request())).status,404);
  Object.assign(process.env,{VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main',SOLDKICKS_COMMUNITY_PRODUCTION:'enabled',
    NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',NEXT_PUBLIC_APP_URL:'https://soldkicks.com'});
  assert.equal((await moderate(request())).status,404);
  process.env.SUPABASE_SERVICE_ROLE_KEY='placeholder';
  assert.equal((await moderate(request())).status,404);
  process.env.SUPABASE_SERVICE_ROLE_KEY='sb_secret_'+('MockSandboxKey'.repeat(3));state.user={...signed,email_confirmed_at:undefined};
  assert.equal((await moderate(request())).status,404);
  state.user=signed;assert.equal((await moderate(request())).status,404); // Legacy email cannot authorize production.
  process.env.SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID=sender;
  state.user={...signed,id:listing};assert.equal((await moderate(request())).status,404);
  process.env.ADMIN_EMAIL='formerly-configured@example.test';
  state.user=signed;assert.equal((await moderate(request())).status,200);
  assert.equal(state.adminCalls,1);
  assert.deepEqual(state.rpc.at(-1),{name:'community_moderate',args:{p_actor:sender,p_action:'mute',p_target:listing,p_minutes:60,p_body:'Repeated spam'}});
});

test('an inactive or depleted listing cannot be submitted as a chat attachment',async()=>{
  reset();
  const response=await POST(post({action:'send',body:'Nice pair',listingId:listing}));
  assert.equal(response.status,409);
  assert.deepEqual(state.rpc.map(r=>r.name),['community_available_listing_ids']);
});

test('photos are isolated Preview-only and require a signed-in user before reaching intake',async()=>{
  reset();
  const {POST:upload,GET:download}=await import('../src/app/api/community/photos/route.ts');
  state.user=null;
  assert.equal((await upload(post({body:'',image:'AAAA'},{path:'/api/community/photos'}))).status,401);
  assert.equal((await download(get('/api/community/photos?id=1'))).status,401);
  state.user=signed;
  assert.equal((await upload(post({body:'',image:'AAAA'},{path:'/api/community/photos'}))).status,404);
  assert.deepEqual(state.rpc,[]);
});

test('server re-encodes real pixels without EXIF and rejects non-photo bytes',async()=>{
  const {normalizeCommunityPhoto}=await import('../src/lib/community-photo.ts');
  const {default:sharp}=await import('sharp');
  const input=await sharp({create:{width:1280,height:640,channels:3,background:'#17478f'}})
    .withExif({IFD0:{Artist:'Fixture only'}}).jpeg().toBuffer();
  assert.ok((await sharp(input).metadata()).exif);
  const output=await normalizeCommunityPhoto(input.toString('base64'));
  const metadata=await sharp(Buffer.from(output,'base64')).metadata();
  assert.equal(metadata.format,'webp');
  assert.equal(metadata.exif,undefined);
  assert.equal(metadata.width,1000);
  assert.equal(metadata.height,500);
  await assert.rejects(normalizeCommunityPhoto(Buffer.from('<svg onload="alert(1)"/>').toString('base64')),{status:400});
});
