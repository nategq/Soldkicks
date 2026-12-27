import {clipInputSide,padClipFrame,smartScanCenterSize} from './smartscan-full-frame';
import {preprocessVersionForMode} from './smartscan-seed-policy.mjs';

// Load the quantized vision-only model lazily, with one inference at a time.
type VisualFrameMode=boolean|'center';
let clipLoader:Promise<{run:(file:File,fullFrame:VisualFrameMode)=>Promise<number[]|undefined>}>|undefined;
let busy=false;
function loadClip(){
  if(!clipLoader)clipLoader=(async()=>{
      const {CLIPVisionModelWithProjection,AutoProcessor,RawImage,env}=await import('@huggingface/transformers');
      env.allowLocalModels=false;
      env.backends.onnx.wasm!.numThreads=1;
      const model=await CLIPVisionModelWithProjection.from_pretrained('Xenova/clip-vit-base-patch32',{dtype:'q8',device:'wasm'});
      const processor=await AutoProcessor.from_pretrained('Xenova/clip-vit-base-patch32');
      return {run:async(file:File,fullFrame:VisualFrameMode)=>{
        const url=URL.createObjectURL(file);
        try{
          let image=await RawImage.fromURL(url);
          if(fullFrame==='center')image=await image.center_crop(...smartScanCenterSize(image.width,image.height));
          if(fullFrame){
            const scale=clipInputSide/Math.max(image.width,image.height);
            const width=Math.max(1,Math.round(image.width*scale));
            const height=Math.max(1,Math.round(image.height*scale));
            const resized=await image.rgb().resize(width,height,{resample:3});
            const pixels=padClipFrame(resized.data,resized.width,resized.height);
            image=new RawImage(pixels,clipInputSide,clipInputSide,3);
          }
          const inputs=await processor(image);
          const output=await model(inputs);
          return Array.from(output.image_embeds.data as Float32Array);
        }finally{URL.revokeObjectURL(url);}
      }};
  })().catch(error=>{clipLoader=undefined;throw error;});
  return clipLoader;
}

export function primeClip(){
  // Fetch model assets only, never a camera frame, while the first view settles.
  void loadClip().catch(()=>{});
}

export async function clipEmbedding(file:File,signal?:AbortSignal,fullFrame:VisualFrameMode=false):Promise<number[]|undefined>{
  if(busy||signal?.aborted)return undefined;
  busy=true;
  try{
    const runner=await loadClip();
    if(signal?.aborted)return undefined;
    const vector=await runner.run(file,fullFrame);
    return vector?.length===512&&vector.every(Number.isFinite)?vector:undefined;
  }catch{return undefined;}
  finally{busy=false;}
}

/** G8: vector plus the preprocessing version that produced it. */
export async function clipEmbeddingWithPreprocess(file:File,signal?:AbortSignal,fullFrame:VisualFrameMode=false){
  const vector=await clipEmbedding(file,signal,fullFrame);
  return vector?{vector,preprocess:preprocessVersionForMode(fullFrame)}:undefined;
}
