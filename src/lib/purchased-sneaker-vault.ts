import {z} from 'zod';

const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
const production='https://aloahvgxogdhyflipppr.supabase.co';
const vaultPhotoPath=/^[0-9a-f-]{36}\/[a-z0-9_-]{1,120}[.](?:webp|png|jpe?g)$/i;
const name=z.string().trim().min(1).max(160);
export const rotationShape=z.array(z.object({pair_name:name})).max(12);
export const vaultShape=z.object({
  public:z.boolean(),
  pairs:z.array(z.object({
    order_id:z.uuid(),pair_name:name,photo_path:z.string().nullable(),shoe_size:z.number().nullable(),
    sizing_system:z.string().nullable(),selected:z.boolean(),
  })).max(100),
});

export function vaultEnvironmentEnabled(env:Record<string,string|undefined>=process.env){
  const origin=env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,'');
  return (env.VERCEL_ENV==='preview'&&origin===sandbox)
    || (env.VERCEL_ENV==='production'&&origin===production&&env.SOLDKICKS_PURCHASED_VAULT==='enabled');
}

export function vaultPhotoUrl(path:string|null,origin=process.env.NEXT_PUBLIC_SUPABASE_URL){
  if(!path||!vaultPhotoPath.test(path)||!origin)return null;
  const base=origin.replace(/\/$/,'');
  if(base!==sandbox&&base!==production)return null;
  return new URL('/storage/v1/object/public/sneaker-photos/'+path,base).href;
}
