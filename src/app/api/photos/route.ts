import {z} from 'zod';
import {account,admin,endpoint,RequestError} from '@/lib/server';
export const GET=endpoint(async()=>{
 const user=await account();
 const client=admin();
 const bucket=client.storage.from('sneaker-photos');
 const {data:hiddenData,error:hiddenError}=await bucket.list(user.id+'/hidden',{limit:1000});
 if(hiddenError)throw hiddenError;
 const hidden=new Set((hiddenData??[]).map(file=>file.name));
 const photos=[];
 for(let offset=0;;offset+=100){
  const {data,error}=await bucket.list(user.id,{limit:100,offset,sortBy:{column:'name',order:'asc'}});
  if(error)throw error;
  for(const file of data??[]){if(hidden.has(file.name)||!file.id||!/^[\w-]+\.(jpg|png|webp)$/.test(file.name))continue;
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
 const name=path.split('/')[1];
 const {error}=await bucket.upload(user.id+'/hidden/'+name,new Blob(['hidden'],{type:'text/plain'}),{contentType:'text/plain',upsert:true});
 if(error)throw error;
 return {hidden:true};
});
