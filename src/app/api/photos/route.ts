import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';
export const GET=endpoint(async()=>{
 const user=await account();
 const client=admin();
 const bucket=client.storage.from('sneaker-photos');
 const photos=[];
 for(let offset=0;;offset+=100){
  const {data,error}=await bucket.list(user.id,{limit:100,offset,sortBy:{column:'name',order:'asc'}});
  if(error)throw error;
  for(const file of data??[]){if(!file.id||!/^[\w-]+\.(jpg|png|webp)$/.test(file.name))continue;
   const path=user.id+'/'+file.name;
   photos.push({path,url:bucket.getPublicUrl(path).data.publicUrl});
  }
  if(!data||data.length<100)break;
 }
 return photos;
});
export const DELETE=endpoint(async request=>{
 const user=await account();
 const {path}=z.object({path:z.string().max(200)}).parse(await request.json());
 if(!path.startsWith(user.id+'/')||! /^[\w-]+\/[\w-]+\.(jpg|png|webp)$/.test(path))throw new RequestError('Invalid photo',403);
 const client=admin();
 const bucket=client.storage.from('sneaker-photos');
 const url=bucket.getPublicUrl(path).data.publicUrl;
 const {data,error}=await client.from('sneaker_listings').select('id').contains('photo_urls',[url]).limit(1);
 if(error)throw error;
 if(data?.length)throw new RequestError('This photo is attached to a listing and cannot be deleted.',409);
 // Fail closed until historical order references and concurrent listing writes can be verified.
 throw new RequestError('Permanent deletion is temporarily disabled to protect historical orders.',409);
});
