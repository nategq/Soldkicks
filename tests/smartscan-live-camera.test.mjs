import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {liveScanGate,measureScanFrame,scanCadenceMs,scanCropRect,scanDeadline,usableScanFrame} from '../src/app/scan/live-scan-gate.ts';
const shoe=Array.from({length:64},(_,i)=>i%2?58:138);
const another=shoe.map(x=>x+40);
test('detects usable live frames without a barcode or shutter',()=>{
  const gate=liveScanGate();
  const plain=Array(64).fill(45);
  assert.equal(gate({signature:plain},0),false);
  assert.equal(gate({signature:plain},700),false);
  assert.equal(gate({signature:shoe},1400),false);
  assert.equal(gate({signature:shoe},2100),true);
  assert.equal(gate({signature:shoe},2800),false);
  assert.equal(gate({signature:another},7400),false);
  assert.equal(gate({signature:another},8100),true);
});
test('camera samples every 400 milliseconds and rejects dim, blown-out, flat, and blurred frames',()=>{
 const sample=fn=>measureScanFrame(Uint8Array.from({length:64},(_,i)=>fn(i%8,Math.floor(i/8))),8,8);
 assert.equal(scanCadenceMs,400);
 for(const invalid of [sample(()=>0),sample(()=>255),sample(()=>120),sample(x=>62+x*15)])
   assert.equal(usableScanFrame(invalid),false);
 const quality=sample(x=>x<4?58:138);
 assert.equal(usableScanFrame(quality),true);
 const gate=liveScanGate();
 assert.equal(gate({signature:shoe,quality},0),true,'usable full frame is matched immediately');
 assert.equal(gate({code:'first',signature:shoe,quality:{brightness:10,contrast:0,sharpness:0}},500),true,'decoded code is not quality gated');
 assert.equal(gate({code:'second',signature:another,quality},1000),true);
 assert.equal(gate({code:'second',signature:another,quality},1500),false);
});

test('one manual quality override does not lift cooldowns or bypass the sample budget',()=>{
 const gate=liveScanGate();
 const invalid={brightness:1,sharpness:0,contrast:0};
 const blank={signature:Array(64).fill(1),quality:invalid};
 assert.equal(gate(blank,0,false),false);
 assert.equal(gate(blank,500,true),true);
 assert.equal(gate(blank,1000,true),false);
 assert.equal(gate(blank,6000,false),false);
 for(let i=0;i<5;i++)assert.equal(gate({...blank,code:'test-'+i},7000+i,true),true);
 assert.equal(gate({...blank,code:'extra'},8000,true),false);
 const portrait=scanCropRect(100,200);
 assert.ok(Math.abs(portrait.x-14)<.01&&Math.abs(portrait.y-28)<.01);
 assert.equal(portrait.width,72);
 assert.equal(portrait.height,144);
});

test('camera shares lazy OCR across result-sheet pauses and starts it before snapshot encoding',()=>{
 const scanner=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
 const camera=readFileSync(new URL('../src/app/scan/live-camera.ts',import.meta.url),'utf8');
 assert.match(scanner,/const readLabel=localLabelReader\(session.signal\);[\s\S]*?restartRecognition.current=\([\s\S]*?\},previous,readLabel,status=>/);
 assert.match(camera,/candidate.label=candidate.exactLookup\?undefined:readLabel\(frame\);[\s\S]*?takeSneakerPhoto\(frame\)/);
 assert.match(camera,/whileScanning\(photo,scanDeadline\(signal,4000\)\)/);
 assert.doesNotMatch(scanner,/SmartScanCameraReticle|inside the box/);
 assert.doesNotMatch(camera,/scanCropRect|scan-reticle/);
 assert.match(camera,/context.drawImage\(video,0,0,side,side\)/);
 assert.match(camera,/if\(signal.aborted\)stop\(\);\s+else sample\(\)/);
 assert.match(scanner,/\.filter\(match=>match.id!==scanResult\?\.matches\[0\]\?\.id&&Boolean\(match.verificationToken\)\)\.slice\(0,3\)/);
});

test('Scan Anyway still requires a ready, active camera and maintains visible stages',()=>{
 const scanner=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
 const camera=readFileSync(new URL('../src/app/scan/live-camera.ts',import.meta.url),'utf8');
 assert.match(scanner,/disabled=\{disabled\|\|cameraWorking\}[\s\S]*?cameraRequest.current.signal.aborted[\s\S]*?\?\x27Check Shoe Now\x27:\x27Scan Anyway\x27/);
 for(const label of ['Scanning shoe or barcode…','Capturing…','Scanning shoe…','Matching catalog…','Checking with Gemini…','Camera access is blocked.'])
   assert.ok(scanner.includes(label));
 assert.match(camera,/document.hidden\|\|video.paused\|\|video.readyState<2/);
 assert.match(camera,/track.readyState==='live'&&track.enabled&&!track.muted/);
 assert.match(camera,/onStatus\('capture_failed'\)/);
 assert.match(camera,/gate\(candidate,performance.now\(\),manual\)/);
});

test('camera OCR is lazy, non-queued, reusable, and terminates on close',async()=>{
 const hook=registerHooks({
   resolve(specifier,context,next){
     if(specifier==='./live-scan-gate')return next(new URL('../src/app/scan/live-scan-gate.ts',import.meta.url).href,context);
     if(specifier==='@/lib/smartscan' || specifier==='@/lib/smartscan-size')
       return next(new URL('../src/'+specifier.slice(2)+'.ts',import.meta.url).href,context);
     return next(specifier,context);
   }
 });
 let localLabelReader;
 try{({localLabelReader}=await import('../src/app/scan/local-camera.ts'));}
 finally{hook.deregister();}
 const controller=new AbortController();
 let started=0,terminated=0,recognitions=0,resolve;
 const worker=async()=>{
   started++;
   return {
     recognize:()=>{
       recognitions++;
       return new Promise(r=>{resolve=r;});
     },
     terminate:async()=>{terminated++;}
   };
 };
 const read=localLabelReader(controller.signal,worker);
 assert.equal(started,0);
 const first=read(new File(['frame'],'test.jpeg'));
 assert.equal(await read(new File(['frame'],'test.jpeg')),undefined);
 await new Promise(setImmediate);
 assert.equal(started,1);
 resolve({data:{text:'STYLE: DZ5485-612 US 10.5'}});
 assert.deepEqual(await first,{styleCode:'DZ5485-612',sizeTag:'US 10.5'});
 const second=read(new File(['frame'],'test.jpeg'));
 await Promise.resolve();
 assert.equal(recognitions,2);
 assert.equal(started,1);
 controller.abort();
 assert.equal(await second,undefined);
 assert.equal(terminated,1);
});

test('treats a new barcode as an immediate hit, without repeatedly submitting one code',()=>{
  const gate=liveScanGate();
  assert.equal(gate({code:'1234',signature:shoe},0),true);
  assert.equal(gate({code:'1234',signature:shoe},1000),false);
  assert.equal(gate({code:'2468',signature:shoe},1500),true);
  for (let i=0;i<4;i++)assert.equal(gate({code:'test'+i,signature:shoe},2000+i*700),true);
  assert.equal(gate({code:'extra',signature:shoe},6000),false);
});
test('after feedback, quietly ignores the same sneaker and re-arms for the next',()=>{
  const gate=liveScanGate({code:'1234',signature:shoe});
  assert.equal(gate({code:'1234',signature:shoe},0),false);
  assert.equal(gate({signature:shoe},700),false);
  assert.equal(gate({signature:shoe},1400),false);
  assert.equal(gate({signature:another},2100),false);
  assert.equal(gate({signature:another},2800),true);
  assert.equal(liveScanGate({code:'1234',signature:shoe})({code:'5678',signature:shoe},0),true);
});
test('public camera has no capture button and feedback only reaches the scanner endpoint before rearming',()=>{
  const source=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(source,/Capture Photo|\/api\/listings/);
  assert.match(source,/startLiveScan\(video,control.signal/);
  assert.match(source,/post<{status:'confirmed'\|'queued'}>\('\/feedback'/);
  assert.match(source,/resumeLiveMatch\(message\)/);
  const resume=source.slice(source.indexOf('function resumeLiveMatch'),source.indexOf('function skipLiveMatch'));
  assert.match(resume,/restartRecognition\.current\?\.\(last\)/);
  assert.doesNotMatch(resume,/closeCamera|openCamera|getUserMedia|stop\(/);
  assert.match(source,/<SmartScanCameraView/);
  const shell=readFileSync(new URL('../src/components/SmartScanCameraView.tsx',import.meta.url),'utf8');
  assert.match(shell,/>Close Camera</);
  assert.match(source,/Not This Sneaker/);
  assert.match(source,/function skipLiveMatch\(\)[\s\S]*?resumeLiveMatch\(\);[\s\S]*?action:'reject'/);
  assert.match(shell,/data-shown=\{Boolean\(result\)\}/);
  assert.match(shell,/SoldKicks SmartScan™/);
  assert.match(shell,/Scan\. Identify\. Discover\./);
  const show=source.slice(source.indexOf('function showCameraResult'),source.indexOf('function reviewCameraMiss'));
  assert.match(show,/recognition\.current\?\.abort\(\)/);
  assert.doesNotMatch(show,/closeCamera|openCamera|getUserMedia|stop\(/);
  assert.match(source,/result=\{fromCamera\?review:undefined\}/);
});

test('camera shutdown cancels recognition deadlines, including child label checks',async()=>{
 const camera=new AbortController();
 const frame=scanDeadline(camera.signal,2000);
 const label=scanDeadline(frame,2000);
 camera.abort();
 assert.equal(frame.aborted,true);
 assert.equal(label.aborted,true);
 const pending=new AbortController();
 const short=scanDeadline(pending.signal,5);
 await new Promise(resolve=>short.addEventListener('abort',resolve,{once:true}));
 assert.equal(short.reason.name,'TimeoutError');
 assert.equal(pending.signal.aborted,false);
});

test('the seller and public camera share the scanner and dialog and the host can borrow video',()=>{
  const publicSource=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  const sellerSource=readFileSync(new URL('../src/components/SmartScan.tsx',import.meta.url),'utf8');
  assert.match(publicSource,/<SmartScanCameraView/);
  assert.match(publicSource,/await inspectAutomaticScan\(/);
  assert.match(publicSource,/<SmartScanVisionConsent/);
  assert.match(sellerSource,/<SharedScanner /);
  assert.match(publicSource,/getVideoSource/);
  assert.match(publicSource,/new MediaStream\(tracks\)/);
  assert.match(publicSource,/ownedStream\.current\?\.getTracks\(\)/);
  assert.doesNotMatch(sellerSource,/<SmartScanCameraView|Confirm Sneaker|Edit Sneaker/);
});

test('shared camera retries only unavailable device constraints, without requesting sound',async()=>{
 const {openSmartScanStream}=await import('../src/app/scan/camera-access.ts');
 const media=Object.getOwnPropertyDescriptor(navigator,'mediaDevices');
 const calls=[];
 let failure='OverconstrainedError';
 Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async constraints=>{
   calls.push(constraints);
   if(constraints.video!==true)throw {name:failure};
   return 'synthetic-stream';
 }}});
 try{
   assert.equal(await openSmartScanStream(new AbortController().signal),'synthetic-stream');
   assert.deepEqual(calls[1],{audio:false,video:true});
   failure='NotAllowedError';
   calls.length=0;
   await assert.rejects(openSmartScanStream(new AbortController().signal),{name:'NotAllowedError'});
   assert.equal(calls.length,1);
 }finally{
   if(media)Object.defineProperty(navigator,'mediaDevices',media);else delete navigator.mediaDevices;
 }
});

test('a different SKU can scan immediately; the just-reviewed SKU waits even across a new angle',async()=>{
 const {recentScanMatches}=await import('../src/app/scan/recent-match.ts');
 const guard=recentScanMatches();
 const shoe={id:'1',source:'catalog',styleCode:'KI6822',brand:'adidas',model:'Spiritain 2000'};
 guard.remember(shoe,1_000);
 assert.equal(guard.has({...shoe,id:'new-result',styleCode:'ki6822'},2_000),true);
 assert.equal(guard.has({...shoe,styleCode:'KJ3051'},2_000),false);
 assert.equal(guard.has(shoe,13_001),false);
});

test('compare only approved catalog storage images, never generated or unrelated image URLs',async()=>{
 const {approvedScanReference}=await import('../src/app/scan/reference-photo.ts');
 const store='https://soldkicks-test.supabase.co';
 const good=store+'/storage/v1/object/public/sneaker-photos/catalog/KI6822.jpg';
 const catalog=url=>({source:'catalog',referencePhotoUrl:url});
 assert.equal(approvedScanReference(catalog(good),store),good);
 assert.equal(approvedScanReference({source:'gemini',referencePhotoUrl:good},store),undefined);
 assert.equal(approvedScanReference(catalog('https://unrelated.example/KI6822.jpg'),store),undefined);
 assert.equal(approvedScanReference(catalog(good.replace('/catalog/','/listing/')),store),undefined);
 assert.equal(approvedScanReference(catalog(good+'?fallback=other'),store),undefined);
 assert.equal(approvedScanReference(catalog(good.replace('KI6822','..%2fprivate')),store),undefined);
});

test('the shared review presents identical controls and never posts a listing',()=>{
 const publicSource=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
 for(const label of ['Yes, this is my sneaker','Not right / Choose another match','Keep Scanning','Edit Sneaker','No approved reference photo available'])
   assert.ok(publicSource.includes(label));
 assert.match(publicSource,/if\(onDraftMatch&&!submitContextActions&&!access.current\)/);
 assert.doesNotMatch(publicSource,/\/api\/listings|Camera Shutter|Take Photo/);
});

test('Safari-style autoplay frames can start scanning even while play() remains unresolved',async()=>{
 const {waitForSmartScanPlayback}=await import('../src/app/scan/camera-access.ts');
 const video=Object.assign(new EventTarget(),{
   muted:false,defaultMuted:false,playsInline:false,paused:true,readyState:0,
   videoWidth:0,videoHeight:0,play:()=>new Promise(()=>{}),
 });
 const signal=new AbortController();
 const ready=waitForSmartScanPlayback(video,signal.signal,1000);
 assert.equal(video.muted,true);
 assert.equal(video.defaultMuted,true);
 assert.equal(video.playsInline,true);
 Object.assign(video,{paused:false,readyState:2,videoWidth:400,videoHeight:600});
 video.dispatchEvent(new Event('loadeddata'));
 await ready;
 const blocked=Object.assign(new EventTarget(),{paused:true,readyState:0,play:async()=>{throw new DOMException('Tap to open','NotAllowedError');}});
 await assert.rejects(waitForSmartScanPlayback(blocked,new AbortController().signal),{name:'NotAllowedError'});
 const paused=Object.assign(new EventTarget(),{paused:true,readyState:0,play:()=>new Promise(()=>{})});
 const stopped=waitForSmartScanPlayback(paused,signal.signal,1000);
 signal.abort();
 await assert.rejects(stopped,{name:'AbortError'});
});

test('rejected or confirmed footwear stays quiet when held in view, even past the recent timer',async()=>{
 const {recentScanMatches}=await import('../src/app/scan/recent-match.ts');
 const guard=recentScanMatches();
 const first={id:'1',source:'catalog',styleCode:'KI6822',brand:'adidas',model:'Spiritain 2000'};
 const second={...first,id:'2',styleCode:'KJ3051'};
 guard.remember(first,0);
 guard.hold(first);
 assert.equal(guard.has(first,120_000),true);
 assert.equal(guard.has(second,120_000),false);
 guard.hold(second);
 assert.equal(guard.has(first,120_000),false);
 assert.equal(guard.has(second,120_000),true);
});

test('public autostart, separate photo controls, and independent local visual and OCR paths remain wired',()=>{
 const view=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
 const lookup=readFileSync(new URL('../src/app/scan/live-lookup.ts',import.meta.url),'utf8');
 assert.match(view,/if\(!autoStart\|\|disabled\|\|mode!=='automatic'\)return/);
 assert.match(view,/await waitForSmartScanPlayback\(video,session.signal\)/);
 assert.match(view,/mode==='photo'&&!getVideoSource/);
 assert.equal((view.match(/await inspectAutomaticScan\(photo/g)||[]).length,2);
 assert.match(view,/capture:'environment'/);
 assert.match(lookup,/const visual=\(async\(\)=>\{[\s\S]*?clipEmbedding\(photo,signal,candidate.label\?'center':false\)[\s\S]*?whileScanning\(readLocalLabelDetails/);
 assert.match(lookup,/if\(result\?\.matches.length\|\|result\?\.pending\)return/);
});

test('camera Search or Edit sheet has a fixed Back to Scan action that does not reject the shoe',()=>{
  const view=readFileSync(new URL('../src/components/SmartScanCameraView.tsx',import.meta.url),'utf8');
  const css=readFileSync(new URL('../src/components/SmartScanCameraView.module.css',import.meta.url),'utf8');
  const scanner=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  assert.ok(view.indexOf('Back to Scan')<view.indexOf('className={styles.sheetContent}'));
  assert.match(view,/if\(result\)onCollapseResult\(\);else onClose\(\)/);
  assert.match(css,/\.sheetActions\s*\{\s*flex:\s*0 0 auto/);
  const close=scanner.split('function collapseCameraResult(){')[1]?.split('function skipLiveMatch(){')[0]??'';
  assert.match(close,/focused\.blur\(\)/);
  assert.match(close,/resumeLiveMatch\(\)/);
  assert.doesNotMatch(close,/post\(|closeCamera\(|skipLiveMatch\(/);
});

test('full-frame fallback preserves the top and bottom of a portrait boot and the ends of a landscape shoe',async()=>{
 const {padClipFrame}=await import('../src/lib/smartscan-full-frame.ts');
 assert.deepEqual([...padClipFrame(new Uint8Array(12).fill(2),2,2,2)],Array(12).fill(2));
 const portrait=Uint8Array.from([...Array(6).fill(7),...Array(6).fill(8),...Array(6).fill(9),...Array(6).fill(10)]);
 const padded=padClipFrame(portrait,2,4,4);
 assert.deepEqual([...padded.slice(0,3)],[123,117,104]);
 assert.deepEqual([...padded.slice(3,9)],Array(6).fill(7));
 assert.deepEqual([...padded.slice(39,45)],Array(6).fill(10));
 const landscape=padClipFrame(Uint8Array.from({length:24},(_,i)=>i+1),4,2,4);
 assert.deepEqual([...landscape.slice(12,36)],Array.from({length:24},(_,i)=>i+1));
 assert.deepEqual([...landscape.slice(36,39)],[123,117,104]);
 assert.throws(()=>padClipFrame(new Uint8Array(2),4,2,4),/Invalid CLIP frame/);
});

test('a gentle center crop is first for live visual scans and full-frame retries are budgeted',async()=>{
 const {wideFrameBudget}=await import('../src/lib/smartscan-full-frame.ts');
 const take=wideFrameBudget();
 assert.equal(take(0),true);
 assert.equal(take(19999),false);
 assert.equal(take(20000),true);
 assert.equal(take(120000),false);
 assert.equal(wideFrameBudget()(0),true);
 const lookup=readFileSync(new URL('../src/app/scan/live-lookup.ts',import.meta.url),'utf8');
 assert.match(lookup,/clipEmbedding\(photo,signal,candidate.label\?'center':false\)[\s\S]*?!result\?\.matches\.length&&!signal\.aborted&&takeFullFramePass\?\.\(\)[\s\S]*?clipEmbedding\(photo,signal,true\)/);
 const library=readFileSync(new URL('../src/components/CatalogReferenceInput.tsx',import.meta.url),'utf8');
 assert.match(library,/clipEmbeddingWithPreprocess\(photo,undefined,'center'\)/); // G8: catalog refs use center crop
 const global=readFileSync(new URL('../src/app/globals.css',import.meta.url),'utf8');
 assert.match(global,/\.smartscan-camera-view video\s*\{[^}]*object-fit: contain/);
});

test('borrowed camera waits briefly for an SDK-owned source and stops waiting on close',async()=>{
 const {waitForSmartScanSource}=await import('../src/app/scan/camera-access.ts');
 const ongoing=new AbortController();
 let polls=0;
 const tracks=[{id:'sdk-owned'}];
 assert.equal(await waitForSmartScanSource(()=>++polls>=3?tracks:undefined,ongoing.signal,100,2),tracks);
 const close=new AbortController();
 const waiting=waitForSmartScanSource(()=>undefined,close.signal,100,5);
 close.abort();
 await assert.rejects(waiting,{name:'AbortError'});
 await assert.rejects(waitForSmartScanSource(()=>undefined,ongoing.signal,10,5),/camera is not ready/i);
});

test('continuous focus is optional and never changes a borrowed broadcast camera',async()=>{
  const {preferSmartScanContinuousFocus}=await import('../src/app/scan/camera-access.ts');
  let applied=0;
  const source={getVideoTracks:()=>[{
    getCapabilities:()=>({focusMode:['continuous']}),
    applyConstraints:async options=>{assert.deepEqual(options,{advanced:[{focusMode:'continuous'}]});applied++;}
  }]};
  const active=new AbortController();
  await preferSmartScanContinuousFocus(source,active.signal);
  active.abort();
  await preferSmartScanContinuousFocus(source,active.signal);
  await preferSmartScanContinuousFocus({getVideoTracks:()=>[{}]},new AbortController().signal);
  assert.equal(applied,1);
  const component=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  assert.ok(component.includes('media=await openSmartScanStream(session.signal);\n        void preferSmartScanContinuousFocus(media,session.signal);'));
});

test('a no-match keeps auto-scanning with visible guidance and errors open an actionable result',()=>{
 const source=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
 const lookup=readFileSync(new URL('../src/app/scan/live-lookup.ts',import.meta.url),'utf8');
 const loop=source.slice(source.indexOf('scanAnyway.current=startLiveScan'),source.indexOf('},previous,readLabel'));
 assert.match(loop,/setCameraMessage\('No catalog match yet\..*Search or Edit Sneaker/);
 assert.match(loop,/showCameraResult\(photo,\{matches:\[\]\},candidate,undefined,candidate.code,undefined,\s+error instanceof Error\?error.message/);
 assert.match(source,/scanComplete&&!chosen&&<section[^>]*aria-label="Scan outcome"/);
 assert.match(source,/No catalog match found/);
 assert.match(source,/Search manually/);
 assert.match(lookup,/Barcode detected\. Matching catalog/);
 assert.match(lookup,/Style code detected\. Matching catalog/);
});

test('loose-shoe fallback preserves a preview of the exact crop until consent',()=>{
 const lookup=readFileSync(new URL('../src/app/scan/live-lookup.ts',import.meta.url),'utf8');
 const consent=readFileSync(new URL('../src/app/scan/vision-consent.tsx',import.meta.url),'utf8');
 assert.match(lookup,/if\(\(paid\|\|candidate.crop\)&&!crop\)return result;[\s\S]*?tryVision\(crop\?\?photo,paid\?result.result:availability,cameraSignal\)/);
 assert.match(consent,/if\(!approved\)return;[\s\S]*?fetch\('\/api\/smartscan\/public\/vision'/);
 assert.match(consent,/The exact frame proposed for sharing/);
});
