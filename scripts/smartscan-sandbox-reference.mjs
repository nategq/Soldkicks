// One operator-approved, immutable published reference. Never uploads visitor frames.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createClient} from '@supabase/supabase-js';
import {assertSandbox,sandbox} from './smartscan-catalog-preview.mjs';

const env=process.env;
if(env.SMARTSCAN_THOROGOOD_SANDBOX_REFERENCE==='approved-804-4200-v1'){
  try{
    if(env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='soldkicks-smartscan-autoscan'
      ||env.STRIPE_MODE!=='test'||env.NEXT_PUBLIC_SUPABASE_URL!==sandbox){
      throw new Error('Unexpected deployment target.');
    }
    const key=env.SUPABASE_SERVICE_ROLE_KEY;
    if(key?.startsWith('eyJ')){
      const claims=JSON.parse(Buffer.from(key.split('.')[1]??'','base64url').toString());
      if(claims.role!=='service_role'||claims.ref!=='uorfkmptxsgwdkezacyc')throw new Error('Wrong sandbox credential.');
    }else assertSandbox(env.NEXT_PUBLIC_SUPABASE_URL,key);
    const file='THOROGOOD-804-4200-0-shoe.jpg';
    const path='catalog/'+file;
    const photo=await readFile(new URL('../data/smartscan/references/'+file,import.meta.url));
    const {sha256,embedding}=JSON.parse(await readFile(new URL('../data/smartscan/references/thorogood-804-4200.json',import.meta.url),'utf8'));
    const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
    if(photo.length>96*1024||digest(photo)!==sha256||!Array.isArray(embedding)||embedding.length!==512
      ||!embedding.every(Number.isFinite)||Math.hypot(...embedding)<0.01)throw new Error('Invalid verified reference manifest.');
    const client=createClient(sandbox,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const approved=client.from('sneaker_catalog');
    const before=await approved.select('id,reference_photo_path,image_embedding,embedding_model').eq('brand','Thorogood')
      .eq('style_code','804-4200').eq('review_status','approved').single();
    if(before.error||!before.data)throw new Error('Exact approved product must exist.');
    if(before.data.reference_photo_path!==null&&before.data.reference_photo_path!==path)throw new Error('Existing reference will not be replaced.');
    const bucket=client.storage.from('sneaker-photos');
    if(before.data.reference_photo_path===null&&before.data.image_embedding===null){
      // Upload by immutable object name without overwriting, then check bytes before referencing.
      const put=await bucket.upload(path,photo,{contentType:'image/jpeg',upsert:false});
      if(put.error&&!/already exists|duplicate/i.test(put.error.message))throw new Error('Could not stage authorized reference.');
      const check=await bucket.download(path);
      if(check.error||digest(Buffer.from(await check.data.arrayBuffer()))!==sha256)throw new Error('Stored reference validation failed.');
      const saved=await approved.update({reference_photo_path:path,image_embedding:JSON.stringify(embedding),embedding_model:'openai/clip-vit-base-patch32'})
        .eq('id',before.data.id).eq('review_status','approved').is('reference_photo_path',null).is('image_embedding',null).select('id').single();
      if(saved.error)throw new Error('Existing product changed; no reference overwrite.');
    }else if(before.data.reference_photo_path!==path||!before.data.image_embedding||before.data.embedding_model!=='openai/clip-vit-base-patch32'){
      throw new Error('Existing reference and vector do not match the staged record.');
    }
    console.log('PASS Sandbox exact Thorogood 804-4200 reference and compatible vector (no production or customer frames).');
  }catch(error){
    console.error('Sandbox reference import failed:',error instanceof Error?error.message:'Unknown failure');
    process.exitCode=1;
  }
}
