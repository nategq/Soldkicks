'use client';

import {useRef,useState} from 'react';
import {clipEmbeddingWithPreprocess} from '@/lib/smartscan-local';
import {CATALOG_REFERENCE_PREPROCESS} from '@/lib/smartscan-seed-policy.mjs';

export default function CatalogReferenceInput(){
 const [note,setNote]=useState('');
 const [vector,setVector]=useState('');
 const [preprocess,setPreprocess]=useState('');
 const attempt=useRef(0);
 return <div className="grid gap-1">
  <label>Reference photo (authorized images only)<input name="reference_photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={async e=>{
    const input=e.currentTarget;
    const version=++attempt.current;
    const file=input.files?.[0];
    setVector('');setPreprocess('');
    input.setCustomValidity('');
    if(!file){setNote('');return;}
    input.setCustomValidity('Wait for the reference photo to finish processing.');
    setNote('Compressing…');
    let bitmap:ImageBitmap|undefined;
    let deadline:number|undefined;
    try{
      if(file.size>8388608)throw new Error('Choose an image under 8 MB.');
      bitmap=await createImageBitmap(file);
      const canvas=document.createElement('canvas');
      const scale=Math.min(1,800/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image compression unavailable.');
      ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      let blob:Blob|null=null;
      for(const quality of [.8,.65,.5,.35]){
        blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
        if(blob&&blob.size<=100000)break;
      }
      if(!blob||blob.size>750000)throw new Error('Choose a smaller image.');
      if(version!==attempt.current)return;
      const photo=new File([blob],'reference.jpg',{type:'image/jpeg'});
      const transfer=new DataTransfer();transfer.items.add(photo);input.files=transfer.files;
      setNote('Preparing visual matching on this device…');
      const result=await Promise.race([
        clipEmbeddingWithPreprocess(photo,undefined,'center'),new Promise<undefined>(resolve=>{deadline=window.setTimeout(resolve,30_000);}),
      ]);
      if(version!==attempt.current)return;
      if(result){
        setVector(JSON.stringify(result.vector));setPreprocess(result.preprocess);setNote('Ready for visual matching after you save and approve.');
      }else setNote('Reference photo is ready, but visual indexing did not finish. You can save the photo or try uploading it again.');
    }catch(error){
      if(version===attempt.current){input.value='';setNote(error instanceof Error?error.message:'Reference photo processing failed.');}
    }finally{
      bitmap?.close();if(deadline!==undefined)window.clearTimeout(deadline);
      if(version===attempt.current)input.setCustomValidity('');
    }
  }}/></label>
  <input type="hidden" name="reference_vector" value={vector}/>
  <input type="hidden" name="reference_preprocess" value={preprocess||CATALOG_REFERENCE_PREPROCESS}/>
  <span role="status" className="muted text-xs">{note}</span>
 </div>;
}
