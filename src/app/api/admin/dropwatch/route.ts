import {after,NextResponse} from 'next/server';
import {z} from 'zod';
import {requireAdministrator} from '@/lib/administrator';
import {admin,validRequestOrigin} from '@/lib/server';
import {uploadReleasePhoto,removeNewReleasePhoto} from '@/app/admin/dropwatch/photos';

import {dispatchDropwatchSocial} from '@/lib/dropwatch-social';

const base='/admin/dropwatch';
const maxBody=2*1024*1024+32*1024;
const eastern=new Intl.DateTimeFormat('sv-SE',{
  timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',
  hour:'2-digit',minute:'2-digit',hourCycle:'h23',
});

function launchTime(date:string,time:string) {
  if(!time) return null;
  z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).parse(time);
  const local=date+' '+time;
  const possibilities=['-04:00','-05:00'].map(offset=>new Date(date+'T'+time+':00'+offset))
    .filter(instant=>eastern.format(instant)===local);
  if(possibilities.length!==1) throw new Error('Ambiguous or unavailable Eastern time');
  return possibilities[0].toISOString();
}

export async function POST(request:Request) {
  if(!validRequestOrigin(request)) return new Response('Forbidden',{status:403});
  const user=await requireAdministrator();
  const target=new URL(base,request.url);
  function result(code:string) {
    target.searchParams.set('result',code);
    return NextResponse.redirect(target,303);
  }
  const size=Number(request.headers.get('content-length'));
  if(!Number.isSafeInteger(size)||size<=0||size>maxBody) return result('photo-limit');
  let newlyUploaded:string|null=null;
  try{
    const form=await request.formData();
    const field=(name:string)=>String(form.get(name)??'').trim();
    const flag=(name:string)=>form.get(name)==='on';
    const id=z.uuid().nullable().parse(field('id')||null);
    if(id) target.searchParams.set('edit',id);
    const release_date=z.iso.date().parse(field('release_date'));
    const status=z.enum(['confirmed','rumored']).parse(field('status'));
    const source=field('source_url');
    const source_url=source?new URL(z.string().max(1000).parse(source)):null;
    if(source_url&&(source_url.protocol!=='https:'||source_url.username||source_url.password)) return result('invalid-source');
    if(status==='confirmed'&&(!source_url||!flag('verified_source'))) return result('invalid-source');
    const retail=field('retail');
    const style_code_sku=z.string().regex(/^[A-Z0-9][A-Z0-9 ._/-]{0,63}$/).parse(field('style_code_sku').toUpperCase());
    const row={
      brand:z.string().min(1).max(64).parse(field('brand')),
      model_name:z.string().min(1).max(120).parse(field('model_name')),
      style_code_sku,
      colorway:z.string().max(120).parse(field('colorway'))||null,
      release_date,
      release_at:launchTime(release_date,field('release_time')),
      status,source_url:source_url?.href??null,
      retail_price_cents:retail?Math.round(Number(z.string().regex(/^\d{1,5}(?:\.\d{1,2})?$/).parse(retail))*100):null,
      featured:flag('featured'),
      published:flag('published'),
    };
    const file=form.get('photo');
    let image_path:string|null|undefined=flag('remove_photo')?null:undefined;
    if(file instanceof File&&file.size){
      if(!flag('permitted_photo')) return result('photo-permission');
      try{
        const photo=await uploadReleasePhoto(file,user.id);
        newlyUploaded=photo.path;
        image_path=photo.path;
      }catch{
        return result('photo-error');
      }
    }
    const change=image_path===undefined?row:{...row,image_path};
    const releases=admin().from('releases');
    let previous:string|null=null;
    if(id&&image_path!==undefined){
      const {data,error}=await releases.select('image_path').eq('id',id).single();
      if(error) throw error;
      previous=data.image_path;
    }
    const save=(lockCatalog:boolean)=>{
      const update=id?releases.update(lockCatalog?{...change,sneakerdb_managed:false}:change).eq('id',id):null;
      const mutation=update&&image_path!==undefined
        ? previous ? update.eq('image_path',previous) : update.is('image_path',null)
        : update??releases.insert(change);
      return mutation.select('id').single();
    };
    const first=await save(true);
    const {data,error}=first.error?.code==='42703'||first.error?.code==='PGRST204'?await save(false):first;
    if(error||!data){
      if(newlyUploaded){
        await removeNewReleasePhoto(newlyUploaded);
        newlyUploaded=null;
      }
      if(error?.code==='23505') return result('duplicate');
      return result('save-error');
    }
    newlyUploaded=null;
    if(previous&&previous!==image_path&&/^[\da-f-]{36}\/[\da-f-]{36}\.(?:jpg|png|webp)$/i.test(previous)){
      try{await removeNewReleasePhoto(previous);}catch{console.error('Could not remove old DropWatch photo');}
    }
    target.searchParams.set('edit',data.id);
    after(dispatchDropwatchSocial);
    return result('saved');
  }catch{
    if(newlyUploaded) await removeNewReleasePhoto(newlyUploaded);
    return result('invalid');
  }
}
