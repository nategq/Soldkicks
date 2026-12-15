import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {createSubjectLock} from '../src/app/scan/subject-lock.ts';

const signature=value=>Array(64).fill(value);
test('automatic subject lock needs two stable positive observations, never just a sharp frame',()=>{
 const lock=createSubjectLock();
 assert.equal(lock.observe(signature(100),false,0),false);
 assert.equal(lock.observe(signature(100),true,700),false);
 assert.equal(lock.observe(signature(150),true,1400),false);
 assert.equal(lock.observe(signature(150),true,2100),true);
 assert.equal(lock.observe(signature(150),false,2800),false);
 assert.equal(lock.observe(signature(150),true,4000),false);
 assert.equal(lock.observe(signature(150),true,7000),false);
 assert.equal(lock.observe(signature(150),false,7100,true),false);
 assert.equal(lock.observe(signature(150),true,7200,true),true);
});

const hook=registerHooks({resolve(spec,ctx,next){
 if(spec==='./local-camera')return next('data:text/javascript,'+encodeURIComponent(`
  export const catalogBarcode=value=>value,focusCrop=async()=>undefined,localLabelReader=()=>async()=>undefined;
  export const snapshotCanvas=v=>({frame:v.currentTime,code:v.code});
  export const takeSneakerPhoto=async c=>new File([String(c.frame)],'camera.jpg',{type:'image/jpeg'});
  export const whileScanning=async p=>p;
 `),ctx);
 if(spec==='@zxing/browser')return next('data:text/javascript,'+encodeURIComponent(
   'export class BrowserMultiFormatReader { decodeFromCanvas(frame){return {getText:()=>frame.code};} }'),ctx);
 if(['./live-scan-gate','./live-review','./subject-lock'].includes(spec))return next(spec+'.ts',ctx);
 return next(spec,ctx);
}});
// Preload the fake decoder; real startup is asynchronous and not part of the virtual clock.
await import('@zxing/browser');
const {startLiveScan}=await import('../src/app/scan/live-camera.ts');
test.after(()=>hook.deregister());

const setup=t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval','Date'],now:1000});
 const previous=globalThis.performance;
 globalThis.performance={now:()=>Date.now()};
 t.after(()=>{globalThis.performance=previous;});
 globalThis.MediaStream=class{getVideoTracks(){return [{enabled:true,muted:false,readyState:'live'}]}};
 globalThis.window={setInterval,clearInterval};
 const video={videoWidth:640,videoHeight:480,readyState:3,paused:false,currentTime:0,code:undefined,srcObject:new MediaStream()};
 globalThis.document={hidden:false,createElement:()=>({getContext:()=>({
   drawImage(){},
   getImageData(){
    const data=new Uint8ClampedArray(96*96*4);
    for(let i=0;i<96*96;i++)data.fill(i%2?208:42,i*4,i*4+3);
    return {data};
   }
 })})};
 const advance=async(ms=800)=>{video.currentTime++;t.mock.timers.tick(ms);await new Promise(setImmediate);};
 return {video,advance};
};
test('random scenery and unlisted barcodes never open a capture; a steady shoe unlocks the original frame',async t=>{
 const {video,advance}=setup(t);const lifecycle=new AbortController();t.after(()=>lifecycle.abort());
 let state='other';const shots=[],misses=[],codes=[];
 const subject={presence:async()=>state,verifyCode:async code=>{codes.push(code);return {matches:[]};}};
 startLiveScan(video,lifecycle.signal,async photo=>shots.push(await photo.text()),undefined,undefined,()=>{},()=>true,
   async photo=>misses.push(await photo.text()),subject);
 await new Promise(setImmediate);
 video.code='001234567890';
 for(let i=0;i<6;i++)await advance();
 assert.deepEqual(shots,[]);
 assert.deepEqual(misses,[]);
 assert.deepEqual(codes,['001234567890']);
 video.code=undefined;state='shoe';
 await advance();assert.equal(shots.length,0);
 await advance();assert.equal(shots.length,1);
 const verified=shots[0];
 state='other'; // A sharper or unrelated frame must not replace the verified shot.
 for(let i=0;i<5;i++)await advance();
 assert.deepEqual(misses,[verified]);
});
test('a catalog-verified box barcode bypasses shoe classification without opening miss review',async t=>{
 const {video,advance}=setup(t);const lifecycle=new AbortController();t.after(()=>lifecycle.abort());
 let captured,missed=false;
 const subject={presence:async()=>'loading',verifyCode:async()=>({matches:[{styleCode:'KJ3051'}],confidence:'exact'})};
 startLiveScan(video,lifecycle.signal,async(_,candidate)=>{captured=candidate;},undefined,undefined,()=>{},()=>true,()=>{missed=true;},subject);
 await new Promise(setImmediate);
 video.code='198328687260';
 for(let i=0;i<5&&!captured;i++)await advance();
 assert.equal(captured?.exactLookup?.matches[0]?.styleCode,'KJ3051');
 for(let i=0;i<5;i++)await advance();
 assert.equal(missed,false);
});
test('blue lights only indicate a scan state: no masking, no bounding box and no camera cropping',()=>{
 const view=readFileSync(new URL('../src/components/SmartScanCameraView.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/components/SmartScanCameraView.module.css',import.meta.url),'utf8');
 assert.match(view,/tracking&&!result[\s\S]*data-phase=\{tracking\} aria-hidden="true"/);
 assert.match(css,/signal[\s\S]*pointer-events: none/);
 assert.match(css,/prefers-reduced-motion/);
 assert.doesNotMatch(css,/100vmax|scan-reticle|object-fit:\s*cover/);
});

test('a cold matcher cannot open a premature miss while a verified shoe lookup is still running',async t=>{
 const {video,advance}=setup(t);const lifecycle=new AbortController();t.after(()=>lifecycle.abort());
 let finish,captured=false,missed=false;
 const subject={presence:async()=>'shoe',verifyCode:async()=>undefined};
 startLiveScan(video,lifecycle.signal,async()=>{captured=true;await new Promise(resolve=>{finish=resolve;});lifecycle.abort();},
   undefined,undefined,()=>{},()=>true,()=>{missed=true;},subject);
 await new Promise(setImmediate);
 await advance();
 assert.equal(captured,true);
 for(let i=0;i<5;i++)await advance();
 assert.equal(missed,false);
 finish();
 await advance();
 assert.equal(missed,false);
});
