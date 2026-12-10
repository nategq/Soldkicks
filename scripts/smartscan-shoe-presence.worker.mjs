// Deployed as a same-origin module worker; separate WASM runtime from CLIP.
import * as ort from './ort.wasm.min.mjs';

const side=224;
const area=side*side;
// ImageNet labels in the checked MobileNetV2 model config: clog, cowboy boot,
// loafer, running shoe, sandal. These scores indicate presence, never identity.
const footwear=[503,515,631,771,775];

ort.env.wasm.numThreads=1;
ort.env.wasm.proxy=false;
ort.env.wasm.initTimeout=25_000;
ort.env.wasm.wasmPaths={
  mjs:new URL('./ort-wasm-simd-threaded.mjs',import.meta.url),
  wasm:new URL('./ort-wasm-simd-threaded.wasm',import.meta.url),
};

function shoeScore(logits){
  if(logits.length!==1001||!logits.every(Number.isFinite))return false;
  const best=Math.max(...logits);
  const bestShoe=Math.max(...footwear.map(index=>logits[index]));
  let total=0;
  for(const value of logits)total+=Math.exp(value-best);
  const relative=Math.exp(bestShoe-best);
  return relative>=.60&&relative/total>=.12;
}

try{
  // Only public static model bytes are fetched; there is no inference API.
  const response=await fetch(new URL('./model.onnx',import.meta.url),{credentials:'omit',signal:AbortSignal.timeout(36_000)});
  if(!response.ok)throw new Error('Model unavailable');
  const session=await ort.InferenceSession.create(await response.arrayBuffer(),{executionProviders:['wasm']});
  self.onmessage=async ({data})=>{
    if(data?.type!=='classify'||!Number.isSafeInteger(data.id)||!(data.pixels instanceof Uint8ClampedArray)||data.pixels.length!==area*4)return;
    const input=new Float32Array(area*3);
    const pixels=data.pixels;
    for(let i=0;i<area;i++){
      input[i]=pixels[i*4]/127.5-1;
      input[area+i]=pixels[i*4+1]/127.5-1;
      input[2*area+i]=pixels[i*4+2]/127.5-1;
    }
    try{
      const output=await session.run({pixel_values:new ort.Tensor('float32',input,[1,3,side,side])});
      self.postMessage({type:'result',id:data.id,shoe:shoeScore(output.logits.data)});
    }catch{self.postMessage({type:'error'});}
  };
  self.postMessage({type:'ready'});
}catch{
  self.postMessage({type:'error'});
}
