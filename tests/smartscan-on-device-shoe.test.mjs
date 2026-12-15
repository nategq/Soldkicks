import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {inspectShoePresence,primeShoePresence,shoeInferenceCrop,shoePresenceState} from '../src/app/scan/on-device-shoe.ts';

test('shoe presence uses a private model crop and a same-origin model worker, not a capture upload',()=>{
  assert.deepEqual(shoeInferenceCrop(640,480),{x:110,y:30,crop:420});
  assert.deepEqual(shoeInferenceCrop(480,640),{x:30,y:110,crop:420});
  const source=readFileSync(new URL('../src/app/scan/on-device-shoe.ts',import.meta.url),'utf8');
  const worker=readFileSync(new URL('../scripts/smartscan-shoe-presence.worker.mjs',import.meta.url),'utf8');
  assert.match(source,/workerPath='\/smartscan-models\/shoe-presence-v1\//);
  assert.doesNotMatch(source,/fetch\(|toDataURL\(|toBlob\(/);
  assert.match(worker,/fetch\(new URL\('\.\/model\.onnx',import\.meta\.url\),\{credentials:'omit'/);
  assert.equal((worker.match(/fetch\(/g)||[]).length,1);
});

test('browser detector fails closed while loading or busy and drops aborted samples',async t=>{
  let worker,stopped=false;
  class FakeWorker{
    constructor(path,options){assert.match(path,/^\/smartscan-models\/shoe-presence-v1\//);assert.equal(options.type,'module');}
    postMessage(payload,transfer){
      assert.equal(payload.type,'classify');assert.equal(payload.pixels.length,224*224*4);
      assert.deepEqual(transfer,[payload.pixels.buffer]);this.pending=payload;
    }
    terminate(){stopped=true;}
    result(shoe){this.onmessage({data:{type:'result',id:this.pending.id,shoe}});}
  }
  const globals={Worker:globalThis.Worker,window:globalThis.window,document:globalThis.document};
  globalThis.Worker=new Proxy(FakeWorker,{construct(Target,args){worker=Reflect.construct(Target,args);return worker;}});
  globalThis.window={};
  globalThis.document={createElement:()=>({getContext:()=>({
    drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(224*224*4)}),
  })})};
  t.after(()=>{
    worker?.onerror();
    for(const [name,original] of Object.entries(globals)){
      if(original===undefined)delete globalThis[name];else globalThis[name]=original;
    }
  });
  const frame={width:640,height:480};
  const current=new AbortController();
  assert.equal(shoePresenceState(),'idle');
  primeShoePresence();
  assert.equal(await inspectShoePresence(frame,current.signal),'loading');
  worker.onmessage({data:{type:'ready'}});
  const first=inspectShoePresence(frame,current.signal);
  assert.equal(await inspectShoePresence(frame,current.signal),'loading','Only one inference may be in flight');
  current.abort();
  assert.equal(await first,'loading','An aborted frame is never shoe evidence');
  worker.result(true);
  const fresh=new AbortController();
  const second=inspectShoePresence(frame,fresh.signal);
  worker.result(false);
  assert.equal(await second,'other');
  const third=inspectShoePresence(frame,fresh.signal);
  worker.result(true);
  assert.equal(await third,'shoe');
  worker.onerror();
  assert.equal(stopped,true);
  assert.equal(await inspectShoePresence(frame,fresh.signal),'unavailable','Unknown detector state is not shoe evidence');
});
