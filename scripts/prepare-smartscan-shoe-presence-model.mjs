// Fixed public model assets only. No customer photos, credentials, or inference requests.
// Google MobileNetV2 (Apache-2.0) Transformers.js conversion, pinned to one immutable revision.
import {createHash,randomUUID} from 'node:crypto';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';

const modelRoot=resolve('node_modules/.cache/soldkicks-shoe-presence/v1');
const release='https://huggingface.co/onnx-community/mobilenet_v2_1.0_224/resolve/c5903ea5f5bb219f02c85a778af0fedf14f502d8/';
const assets=[
  ['config.json','03a616e64c6ddd4c5b83a73eb7b486e5709e5cfedeff49e5acb586c19c527736',80_000],
  ['preprocessor_config.json','da177c827eb07a2cd6e3fa34e2351ab8ef668939d824d9c242b0cc7a1dfc740a',1_000],
  ['onnx/model.onnx','a86af476bbfa58ec86cae5f17d3d17d88c3c2b489e8ae2bd7e02421257f14dc2',15_000_000],
];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function prepare([name,expected,maxBytes]){
  const destination=resolve(modelRoot,name);
  const existing=await readFile(destination).catch(()=>null);
  if(existing&&sha(existing)===expected)return;
  const response=await fetch(release+name,{signal:AbortSignal.timeout(90_000)});
  if(!response.ok||!response.body)throw new Error('Could not download the pinned SmartScan model asset '+name+' (HTTP '+response.status+').');
  const reader=response.body.getReader();
  const chunks=[];
  let size=0;
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>maxBytes)throw new Error('Pinned SmartScan model asset exceeded its size limit: '+name);
      chunks.push(value);
    }
  }finally{await reader.cancel().catch(()=>{});}
  const bytes=Buffer.concat(chunks);
  if(sha(bytes)!==expected)throw new Error('Pinned SmartScan model checksum mismatch: '+name);
  await mkdir(dirname(destination),{recursive:true});
  const temp=destination+'.'+randomUUID()+'.download';
  try{
    await writeFile(temp,bytes,{flag:'wx'});
    await rename(temp,destination);
  }finally{await rm(temp,{force:true}).catch(()=>{});}
}

await Promise.all(assets.map(prepare));

// The browser worker is built from the same FP32 model as the server check.
// Keep generated public copies out of Git and version the immutable URL.
const browserRoot=resolve('public/smartscan-models/shoe-presence-v1');
const wasmRoot=resolve('node_modules/onnxruntime-web/dist');
const browser=[
  [resolve(modelRoot,'onnx/model.onnx'),'model.onnx',assets[2][1]],
  [resolve(wasmRoot,'ort.wasm.min.mjs'),'ort.wasm.min.mjs','0cb5ac5be2c414d5b9e361f857108630c6d6e24a5ab9be3cf5f761de55289e94'],
  [resolve(wasmRoot,'ort-wasm-simd-threaded.mjs'),'ort-wasm-simd-threaded.mjs','43c25054b6b9ac000f786c65545ff83a45f871e0e310e8c2f4d48a363bb66db4'],
  [resolve(wasmRoot,'ort-wasm-simd-threaded.wasm'),'ort-wasm-simd-threaded.wasm','f061472c6e77d6d50d079aacdc0ff9b63fee287ddd2cbf46cf62438d3891de2b'],
  [resolve('scripts/smartscan-shoe-presence.worker.mjs'),'shoe-presence.worker.mjs'],
  [resolve('scripts/smartscan-shoe-presence-licenses.txt'),'LICENSES.txt'],
];
await mkdir(browserRoot,{recursive:true});
await Promise.all(browser.map(async ([source,name,expected])=>{
  const bytes=await readFile(source);
  if(expected&&sha(bytes)!==expected)throw new Error('Pinned SmartScan browser asset checksum mismatch: '+name);
  await writeFile(resolve(browserRoot,name),bytes);
}));
console.log('SmartScan shoe-presence model: pinned server and same-origin browser assets verified.');
