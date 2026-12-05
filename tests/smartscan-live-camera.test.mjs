import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {liveScanGate,scanDeadline} from '../src/app/scan/live-scan-gate.ts';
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
  assert.match(source,/if\(last\)\{clear\(\);await openCamera\(last,message\);\}/);
  assert.match(source,/<SmartScanCameraView/);
  const shell=readFileSync(new URL('../src/components/SmartScanCameraView.tsx',import.meta.url),'utf8');
  assert.match(shell,/>Close Camera</);
  assert.match(source,/Not This Sneaker/);
  assert.match(source,/function skipLiveMatch\(\)[\s\S]*?clear\(\);\s*void openCamera\(last\);/);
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

test('the seller and public camera share the scanner and dialog while Live Studio remains one tap',()=>{
  const publicSource=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  const sellerSource=readFileSync(new URL('../src/components/SmartScan.tsx',import.meta.url),'utf8');
  for(const source of [publicSource,sellerSource]){
    assert.match(source,/<SmartScanCameraView/);
    assert.match(source,/await inspectAutomaticScan\(/);
  }
  assert.match(sellerSource,/studio&&snapshot.*scan\(snapshot\)/);
  assert.match(sellerSource,/<SmartScanVisionConsent/);
  assert.match(publicSource,/<SmartScanVisionConsent/);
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
