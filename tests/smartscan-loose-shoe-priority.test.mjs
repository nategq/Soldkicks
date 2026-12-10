import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';

// Execute the live waterfall with a tiny deterministic on-device embedding
// stub. Never send an image, make a provider call, or use a real camera.
const hook=registerHooks({resolve(specifier,context,next){
  if(specifier==='@/lib/smartscan-local')
    return next('data:text/javascript,export function primeClip(){};export async function clipEmbedding(file,signal,whole){return Array(512).fill(whole ? file.size : 0)}',context);
  if(specifier.startsWith('./')&&context.parentURL?.includes('/src/app/scan/')&&!specifier.includes('.ts'))
    return next(new URL(specifier+'.ts',context.parentURL).href,context);
  if(specifier.startsWith('@/lib/'))
    return next(new URL('../src/'+specifier.slice(2)+'.ts',import.meta.url).href,context);
  return next(specifier,context);
}});
let inspectLiveScan,inspectAutomaticScan;
try{({inspectLiveScan,inspectAutomaticScan}=await import('../src/app/scan/live-lookup.ts'));}
finally{hook.deregister();}
const frame=new File(['fixture'],'shoe.jpg',{type:'image/jpeg'});
const ready=Promise.resolve({matches:[],visualAvailable:true});
const catalog=(styleCode,confidence)=>({matches:[{styleCode,source:'catalog'}],confidence});
const noMatch={matches:[],confidence:null};
const testSignal=(t)=>{
  const c=new AbortController();
  t.after(()=>c.abort());
  return c.signal;
};

test('a loose-shoe visual card does not wait for the OCR timeout on a steady capture',async t=>{
  const requests=[];
  const start=performance.now();
  const result=await inspectLiveScan(frame,{signature:[22],crop:new Promise(()=>{}),label:new Promise(()=>{})},
    ready,testSignal(t),async req=>{
      requests.push(Object.keys(req));
      return catalog('KJ3051','possible');
    });
  assert.ok(performance.now()-start<1500,'visual match should not wait for the 4-second OCR deadline');
  assert.equal(result.result?.matches[0]?.styleCode,'KJ3051');
  assert.equal(result.result?.confidence,'possible');
  assert.deepEqual(result.embedding,Array(512).fill(frame.size),'the full live snapshot is embedded without waiting for the consent crop');
  assert.deepEqual(requests,[['embedding']]);
});

test('an exact OCR code resolving as the visual match lands wins on mobile',async t=>{
  let finishLabel;
  const label=new Promise(resolve=>{finishLabel=resolve;});
  const requests=[];
  const result=await inspectLiveScan(frame,{signature:[22],crop:Promise.resolve(frame),label},
    ready,testSignal(t),async req=>{
      requests.push(Object.keys(req));
      if(req.embedding){
        setTimeout(()=>finishLabel({styleCode:'KI6822',sizeTag:'US 10.5'}),5);
        return catalog('KJ3051','possible');
      }
      return catalog('KI6822','exact');
    });
  assert.deepEqual(requests,[['embedding'],['code']]);
  assert.equal(result.result?.matches[0]?.styleCode,'KI6822');
  assert.equal(result.size,'US 10.5');
  assert.equal(result.embedding,undefined);
});

test('a visual miss keeps waiting for label evidence and does not duplicate the visual lookup',async t=>{
  let finishLabel;
  const label=new Promise(resolve=>{finishLabel=resolve;});
  let visualCalls=0;
  const result=await inspectLiveScan(frame,{signature:[22],crop:Promise.resolve(frame),label},
    ready,testSignal(t),async req=>{
      assert.ok(req.embedding);
      visualCalls++;
      setTimeout(()=>finishLabel(undefined),5);
      return noMatch;
    });
  assert.equal(visualCalls,1);
  assert.deepEqual(result.result,noMatch);
});

test('a decoded barcode stays on the exact-code path without a parallel image lookup',async t=>{
  const requests=[];
  const result=await inspectLiveScan(frame,{code:'123456789012',signature:[22],label:new Promise(()=>{})},
    ready,testSignal(t),async req=>{
      requests.push(Object.keys(req));
      return catalog('KI6822','exact');
    });
  assert.deepEqual(requests,[['code']]);
  assert.equal(result.result?.matches[0]?.styleCode,'KI6822');
});


test('a local timeout still offers the free Gemini crop for a live loose shoe',async t=>{
  const camera=testSignal(t);
  const local=new AbortController();
  const available={matches:[],visualAvailable:false,visionAvailable:true,verificationToken:'test-proof'};
  const original=new File(['wide frame'],'full.jpg',{type:'image/jpeg'});
  const candidate={signature:[22],crop:Promise.resolve(frame),label:Promise.resolve(undefined)};
  local.abort(new DOMException('Scan took too long','TimeoutError'));
  let offered=0;
  const result=await inspectAutomaticScan(original,candidate,Promise.resolve(available),local.signal,camera,async(photo,proof,signal)=>{
    offered++;
    assert.equal(photo,frame);
    assert.equal(proof,available);
    assert.equal(signal.aborted,false);
    return {matches:[{model:'Uncataloged shoe',source:'gemini'}]};
  });
  assert.equal(offered,1);
  assert.equal(result.result.matches[0].source,'gemini');
});

test('a timed-out barcode scan and a closed camera do not offer the fallback',async t=>{
  const local=new AbortController();
  local.abort();
  const available=Promise.resolve({matches:[],visionAvailable:true,verificationToken:'test-proof'});
  const candidate={signature:[22],crop:Promise.resolve(frame),label:Promise.resolve(undefined)};
  const forbidden=async()=>assert.fail('Unexpected Gemini offer');
  await inspectAutomaticScan(frame,{...candidate,code:'123456789012'},available,local.signal,testSignal(t),forbidden);
  await inspectAutomaticScan(frame,candidate,available,local.signal,local.signal,forbidden);
});
