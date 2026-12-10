import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {registerHooks} from 'node:module';
import sharp from 'sharp';
import {liveReviewMs,liveReviewScore} from '../src/app/scan/live-review.ts';
import {smartScanCenterSize} from '../src/lib/smartscan-full-frame.ts';

test('3-second review favors a clear frame without forcing the camera into a square',()=>{
  assert.equal(liveReviewMs,3000);
  assert.deepEqual(smartScanCenterSize(1280,720),[1164,604]);
  assert.deepEqual(smartScanCenterSize(720,1280),[604,1164]);
  const score=(brightness,contrast,sharpness)=>liveReviewScore({brightness,contrast,sharpness});
  assert.equal(score(250,80,200),-1);
  assert.equal(score(125,0,0),-1);
  assert.ok(score(115,90,120)>score(118,95,9));
  const camera=readFileSync(new URL('../src/app/scan/live-camera.ts',import.meta.url),'utf8');
  assert.match(camera,/score>\(best\?\.score\?\?-1\)[\s\S]*?onUnresolved|onUnresolved\(photo,saved.candidate\)[\s\S]*?score>\(best\?\.score\?\?-1\)/);
  assert.match(camera,/signal.aborted\|\|!hasLiveFrame\(\)\|\|!canSample\(\)/);
  assert.match(camera,/signal.addEventListener\('abort',stop/);
});

let user,prior,errorAfter,ops=[];
globalThis.smartscanFixtures={
 revalidatePath:()=>ops.push('revalidate'),viewer:()=>user,validRequestOrigin:request=>request.headers.get('origin')==='https://soldkicks.com',
 admin:()=>({
  from:()=>({
    select:()=>({ilike:()=>({limit:()=>Promise.resolve({data:prior?[prior]:[]})})}),
    insert:data=>{ops.push(['insert',data]);return {select:()=>({single:()=>Promise.resolve(errorAfter?{error:errorAfter}:{data:{id:'new'}})})};},
    update:data=>{
      ops.push(['update',data]);
      const result={eq:(...args)=>{ops.push(['eq',...args]);return result;},is:(...args)=>{ops.push(['is',...args]);return result;},
        select:()=>({maybeSingle:()=>Promise.resolve({data:{id:prior.id}})})};
      return result;
    },
  }),
  storage:{from:()=>({
   upload:(path,bytes,config)=>{ops.push(['upload',path,bytes,config]);return Promise.resolve({error:null});},
   remove:paths=>{ops.push(['remove',paths]);return Promise.resolve({error:null});},
  })},
 }),
};
const moduleSrc=js=>'data:text/javascript,'+encodeURIComponent(js);
const hook=registerHooks({resolve(spec,ctx,next){
 const stub={
  'next/server': 'export const NextResponse=Response;',
  'next/cache': 'export const revalidatePath=globalThis.smartscanFixtures.revalidatePath;',
  '@/lib/server': 'export const {admin,viewer,validRequestOrigin}=globalThis.smartscanFixtures;',
  '@/lib/soldkicks-admin-access.mjs': 'export const hasSoldKicksAdminAccess=u=>u?.verifiedOwner===true;',
  '@/lib/smartscan-reference-scope': 'export const smartScanApprovedReferencesEnabled=()=>true;',
 };
 if(stub[spec])return next(moduleSrc(stub[spec]),ctx);
 if(spec.startsWith('@/lib/'))return next(new URL('../src/'+spec.slice(2)+'.ts',import.meta.url).href,ctx);
 if(spec==='./smartscan-size')return next(new URL('../src/lib/smartscan-size.ts',import.meta.url).href,ctx);
 return next(spec,ctx);
}});
let POST;
try{({POST}=await import('../src/app/api/admin/smartscan-catalog/route.ts'));}finally{hook.deregister();}
const image=await sharp({create:{width:64,height:64,channels:3,background:'#1665AA'}}).jpeg().toBuffer();
const request=(options={})=>{
 const {origin='https://soldkicks.com',rights=true,vector=Array(512).fill(.05)}=options;
 const form=new FormData();
 for(const [key,value] of Object.entries({brand:'DemoBrand',model:'Demo Shoe',style:'QA-SKU123',vector:JSON.stringify(vector)}))form.set(key,value);
 if(rights)form.set('approved_reference','on');
 form.set('photo',new File([image],'camera.jpg',{type:'image/jpeg'}));
 return new Request('https://soldkicks.com/api/admin/smartscan-catalog',{method:'POST',headers:{origin},body:form});
};
test('only the verified owner on SoldKicks can publish a rights-cleared frame with a 512-vector',async()=>{
 ops=[]; user=null;
 assert.equal((await POST(request())).status,403);
 user={verifiedOwner:true};
 assert.equal((await POST(request({origin:'https://elsewhere.example'}))).status,403);
 assert.equal((await POST(request({rights:false}))).status,400);
 assert.equal((await POST(request({vector:[1]}))).status,400);
 assert.deepEqual(ops,[]);
});
test('a fresh owner scan creates an approved reference, not a marketplace listing',async()=>{
 ops=[];user={verifiedOwner:true};prior=null;
 const response=await POST(request());
 assert.equal(response.status,201);
 assert.deepEqual(await response.json(),{style:'QA-SKU123'});
 const [,path,bytes,config]=ops.find(x=>x[0]==='upload');
 assert.equal(config.upsert,false);
 assert.equal((await sharp(bytes).metadata()).exif,undefined);
 const [,row]=ops.find(x=>x[0]==='insert');
 assert.equal(row.review_status,'approved');
 assert.equal(row.reference_photo_path,path);
 assert.ok(Math.abs(Math.hypot(...JSON.parse(row.image_embedding))-1)<1e-9);
});
test('existing references and mismatched identity cannot be overwritten; a matching blank record is fill-only',async()=>{
 const item={id:'catalog',brand:'DemoBrand',model:'Demo Shoe',style_code:'QA-SKU123',review_status:'approved'};
 ops=[];prior={...item,reference_photo_path:'catalog/old.jpg'};
 assert.equal((await POST(request())).status,409);
 prior={...item,model:'Different model'};
 assert.equal((await POST(request())).status,409);
 assert.deepEqual(ops,[]);
 prior=item;
 assert.equal((await POST(request())).status,201);
 assert.deepEqual(ops.filter(x=>x[0]==='is').map(x=>x[1]),['reference_photo_path','image_embedding','embedding_model']);
 assert.deepEqual(Object.keys(ops.find(x=>x[0]==='update')[1]),['reference_photo_path','image_embedding','embedding_model']);
});
test('a duplicate discovered at insert cleans up only the new upload',async()=>{
 ops=[];prior=null;errorAfter={code:'23505'};
 const response=await POST(request());
 assert.equal(response.status,409);
 assert.deepEqual(ops.find(x=>x[0]==='remove')[1],[ops.find(x=>x[0]==='upload')[1]]);
});

test('guests can compare and send a catalog suggestion without uploading a frame',()=>{
  const page=readFileSync(new URL('../src/app/scan/page.tsx',import.meta.url),'utf8');
  const scanner=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  assert.match(page,/no sign-in needed/);
  assert.match(scanner,/Identifies the model\. Does not verify authenticity\./);
  assert.match(scanner,/capture.current\?\.photo===photo&&ready\?\.verificationToken/);
  const feedback=scanner.slice(scanner.indexOf("post<{status:'confirmed'|'queued'}>('/feedback'"));
  assert.doesNotMatch(feedback.slice(0,500),/photo:|formData|embedding:/);
  assert.match(scanner,/canSaveCatalog&&fromCamera&&sheetCapture&&!scanIssue/);
});
