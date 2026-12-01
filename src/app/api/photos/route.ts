import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';
import type {LibraryPhoto} from '@/lib/listing-photos';

export const GET=endpoint(async()=>{
 const user=await account();
 const client=admin();
 const bucket=client.storage.from('sneaker-photos');
 const hidden=new Set<string>();
 for(let offset=0;;offset+=100){
  const {data,error}=await client.from('hidden_library_photos').select('path')
    .eq('seller_id',user.id).order('path').range(offset,offset+99);
  if(error)throw error;
  for(const photo of data)hidden.add(photo.path);
  if(data.length<100)break;
 }
 const photos:LibraryPhoto[]=[];
 for(let offset=0;;offset+=100){
  const {data,error}=await bucket.list(user.id,{limit:100,offset,sortBy:{column:'name',order:'asc'}});
  if(error)throw error;
  for(const file of data){
   if(!file.id||!/^[\w-]+\.(jpg|png|webp)$/.test(file.name))continue;
   const path=user.id+'/'+file.name;
   if(!hidden.has(path))photos.push({path,url:bucket.getPublicUrl(path).data.publicUrl});
  }
  if(data.length<100)break;
 }
 return photos;
});

export const DELETE=endpoint(async request=>{
 const user=await account();
 const {path}=z.object({path:z.string().max(200)}).parse(await request.json());
 if(!path.startsWith(user.id+'/')||! /^[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(path))throw new RequestError('Invalid photo',403);
 const client=admin();
 const bucket=client.storage.from('sneaker-photos');
 const {data:exists,error:storageError}=await bucket.exists(path);
 if(storageError)throw storageError;
 if(!exists)throw new RequestError('Photo not found',404);
 const {data:hidden,error}=await client.rpc('hide_library_photo',{
  seller:user.id,photo_path:path,photo_url:bucket.getPublicUrl(path).data.publicUrl,
 });
 if(error)throw error;
 if(!hidden)throw new RequestError('This photo is attached to an active listing, active auction, or completed order.',409);
 return {hidden:true};
});
