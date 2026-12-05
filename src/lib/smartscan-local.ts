// Load the quantized vision-only model lazily, with one inference at a time.
let clipLoader:Promise<{run:(file:File)=>Promise<number[]>}>|undefined;
let busy=false;
function loadClip(){
  if(!clipLoader)clipLoader=(async()=>{
      const {CLIPVisionModelWithProjection,AutoProcessor,RawImage,env}=await import('@huggingface/transformers');
      env.allowLocalModels=false;
      env.backends.onnx.wasm!.numThreads=1;
      const model=await CLIPVisionModelWithProjection.from_pretrained('Xenova/clip-vit-base-patch32',{dtype:'q8',device:'wasm'});
      const processor=await AutoProcessor.from_pretrained('Xenova/clip-vit-base-patch32');
      return {run:async(file:File)=>{
        const url=URL.createObjectURL(file);
        try{
          const image=await RawImage.fromURL(url);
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

export async function clipEmbedding(file:File,signal?:AbortSignal):Promise<number[]|undefined>{
  if(busy||signal?.aborted)return undefined;
  busy=true;
  try{
    const runner=await loadClip();
    if(signal?.aborted)return undefined;
    const vector=await runner.run(file);
    return vector.length===512&&vector.every(Number.isFinite)?vector:undefined;
  }catch{return undefined;}
  finally{busy=false;}
}
