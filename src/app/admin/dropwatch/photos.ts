import 'server-only';
import {randomUUID} from 'node:crypto';
import {admin} from '@/lib/server';

const bucket='dropwatch-images';
const png=[137,80,78,71,13,10,26,10];

export async function uploadReleasePhoto(file:File,userId:string) {
  if(file.size<16 || file.size>2*1024*1024) throw new Error('Unsupported photo size');
  const bytes=new Uint8Array(await file.arrayBuffer());
  const isPng=png.every((byte,index)=>bytes[index]===byte);
  const isJpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  const isWebp=String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&String.fromCharCode(...bytes.subarray(8,12))==='WEBP';
  const format=isPng&&file.type==='image/png'?'png':isJpeg&&file.type==='image/jpeg'?'jpg':isWebp&&file.type==='image/webp'?'webp':null;
  if(!format) throw new Error('Unsupported photo format');
  const path=userId+'/'+randomUUID()+'.'+format;
  const storage=admin().storage.from(bucket);
  const {error}=await storage.upload(path,bytes,{contentType:file.type,upsert:false,cacheControl:'60'});
  if(error) throw error;
  return {path,url:storage.getPublicUrl(path).data.publicUrl};
}

export async function removeNewReleasePhoto(path:string) {
  await admin().storage.from(bucket).remove([path]);
}
