'use client';
import {useState} from 'react';
export default function CatalogReferenceInput(){
 const [note,setNote]=useState('');
 return <label>Reference photo (authorized images only)<input name="reference_photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={async e=>{
 const input=e.currentTarget;const file=input.files?.[0];if(!file)return;
 input.setCustomValidity('Wait for photo compression.');setNote('Compressing…');
 let bitmap:ImageBitmap|undefined;
 try{
 if(file.size>8388608)throw new Error('Choose an image under 8 MB.');
 bitmap=await createImageBitmap(file);
 const canvas=document.createElement('canvas');const scale=Math.min(1,800/Math.max(bitmap.width,bitmap.height));canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
 const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Image compression unavailable.');
 ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
 let blob:Blob|null=null;
 for(const quality of [.8,.65,.5,.35]){blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));if(blob&&blob.size<=100000)break;}
 if(!blob||blob.size>750000)throw new Error('Choose a smaller image.');
 if(input.files?.[0]!==file)return;
 const transfer=new DataTransfer();transfer.items.add(new File([blob],'reference.jpg',{type:'image/jpeg'}));input.files=transfer.files;setNote('Compressed to '+Math.round(blob.size/1000)+' KB.');
 }catch(error){if(input.files?.[0]===file){input.value='';setNote(error instanceof Error?error.message:'Compression failed.');}}finally{bitmap?.close();input.setCustomValidity('');}
 }}/><span role="status" className="muted text-xs">{note}</span></label>;
}
