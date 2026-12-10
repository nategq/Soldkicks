import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';

let actor,envAllowed=true,photoAllowed=true,rpc=[];
process.env.SUPABASE_SERVICE_ROLE_KEY='fixture-local-do-not-use';
const fixture={
  admin:()=>({rpc:async(name,params)=>{
    rpc.push([name,params]);
    return {data:name==='public_smartscan_admit'?true:{state:name==='smartscan_crowd_admin_lock'?'locked':'pending',approvals:0},error:null};
  }}),
  validRequestOrigin:r=>r.headers.get('origin')==='https://soldkicks.com',
  viewer:async()=>actor,
  hasSoldKicksAdminAccess:u=>u?.owner===true,
  smartScanApprovedReferencesEnabled:()=>envAllowed,
  parseCrowdIdentity:input=>input.model==='bad'?{ok:false,error:'Enter a real model.'}:{ok:true,identity:input},
  validateCrowdPhoto:async()=>photoAllowed?{ok:true,vector:Array(512).fill(.04)}:{ok:false,error:'Could not confirm a shoe in the frame.'},
  NextResponse:class extends Response{
    static json(body,init){
      const r=new this(JSON.stringify(body),{...init,headers:{'content-type':'application/json'}});
      r.cookies={set:(name,value,options)=>{
        assert.equal(options.httpOnly,true);assert.equal(options.secure,true);
        r.headers.set('set-cookie',name+'='+value+'; Secure; HttpOnly');
      }};
      return r;
    }
  },
  revalidatePath:()=>{},
};
globalThis.crowdFixture=fixture;
const exportsByPath={
  'next/server':['NextResponse'],
  'next/cache':['revalidatePath'],
  '@/lib/server':['admin','viewer','validRequestOrigin'],
  '@/lib/soldkicks-admin-access.mjs':['hasSoldKicksAdminAccess'],
  '@/lib/smartscan-reference-scope':['smartScanApprovedReferencesEnabled'],
  '@/lib/smartscan-crowd-sanity':['parseCrowdIdentity','validateCrowdPhoto'],
};
const hook=registerHooks({resolve(spec,ctx,next){
  if(exportsByPath[spec])return next('data:text/javascript,'+encodeURIComponent('export const {'+exportsByPath[spec].join(',')+'}=globalThis.crowdFixture;'),ctx);
  if(spec==='@/lib/public-smartscan')return next(new URL('../src/lib/public-smartscan.ts',import.meta.url).href,ctx);
  return next(spec,ctx);
}});
let POST;
try{({POST}=await import('../src/app/api/smartscan/crowd/route.ts'));}finally{hook.deregister();}
const post=(fields={},cookie='',origin='https://soldkicks.com')=>{
  const form=new FormData();
  for(const [key,value] of Object.entries({brand:'Nike',model:'Air Force 1',colorway:'White',sku:'CW2288-111',action:'vote',vector:'[]',...fields}))form.set(key,value);
  form.set('photo',new File(['local-fixture-bytes'],'fixture.jpg',{type:'image/jpeg'}));
  return POST(new Request('https://soldkicks.com/api/smartscan/crowd',{method:'POST',headers:{origin,cookie},body:form}));
};
test('guest proposal identity is server-bound while verified accounts use one persistent UUID',async()=>{
  rpc=[];actor=null;
  const first=await post();
  const cookie=first.headers.get('set-cookie').split(';')[0];
  const guest=rpc.at(-1)[1];
  assert.equal(guest.p_voter,null);
  assert.match(guest.p_session,/^[0-9a-f]{64}$/);
  await post({},cookie);
  assert.equal(rpc.at(-1)[1].p_session,guest.p_session);
  actor={id:'account',email_confirmed_at:'today',is_anonymous:false};
  await post({},cookie);
  assert.equal(rpc.at(-1)[1].p_voter,'account');
  assert.equal(rpc.at(-1)[1].p_session,null);
});
test('admin authorization and validation precede a write; pending lock is owner-only',async()=>{
  actor=null;rpc=[];
  assert.equal((await post({action:'admin-lock'})).status,403);
  assert.deepEqual(rpc,[]);
  actor={id:'owner',owner:true};
  assert.equal((await post({action:'admin-lock',model:'bad',identity_verified:'on'})).status,400);
  photoAllowed=false;
  assert.equal((await post({action:'admin-lock',identity_verified:'on'})).status,422);
  assert.ok(rpc.every(([name])=>name==='public_smartscan_admit'));
  photoAllowed=true;
  const id='b63c8c9a-05e6-4f70-8880-180a78582d20';
  const r=await post({action:'admin-lock',submission_id:id});
  assert.equal(r.status,200);
  assert.equal(rpc.at(-1)[1].p_submission,id);
  assert.equal(rpc.at(-1)[1].p_admin,'owner');
  assert.equal(rpc.at(-1)[1].p_embedding,null);
});
test('approval UI changes do not modify the camera shell or its capture entry points',()=>{
  const s=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  assert.match(s,/startLiveScan\(video,control.signal/);
  assert.match(s,/frozenFrame=\{reviewUnmatched&&fromCamera&&!scanResult\?\.matches.length&&!scanIssue\?photoUrl:undefined\}/);
  assert.match(s,/reviewUnmatched&&fromCamera&&sheetCapture&&!scanIssue&&\s+<CrowdCatalogForm/);
});

test('SmartScan keeps catalog MSRP next to the reference and links the exact verified style',()=>{
  const source=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  const compare=source.split('<h2 className="!text-sm sm:!text-xl">Catalog result</h2>')[1].split('<CrowdCatalogForm')[0];
  assert.match(compare,/Original U\.S\. retail \(MSRP\)/);
  assert.match(compare,/current.source==='catalog'&&typeof current.retailPrice==='number'/);
  assert.match(compare,/dollars.format\(current.retailPrice\):'Retail price unverified'/);
  assert.match(compare,/\/footwear-library\/\x27\+encodeURIComponent\(current.id\)/);
});


test('reference picker exposes preserved photos, USD retail and an explicit single-click approval',()=>{
  const source=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  assert.match(source,/aria-label="Sneaker reference picker"/);
  assert.match(source,/src=\{referenceUrl\(match\)\}/);
  assert.match(source,/onClick=\{\(\)=>void pickReference\(match,searchResult\)\}/);
  assert.match(source,/select\(match,result\);[\s\S]*?submitCrowdFrame\(frame.photo,form,'vote'/);
  assert.match(source,/'#library-sellers'/);
  assert.match(source,/href="\/library"/);
});
