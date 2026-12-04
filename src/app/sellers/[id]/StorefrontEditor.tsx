'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {browserDb} from '@/lib/browser';
import {storefrontAccents,storefrontImageExtensions,storefrontLiveLabels,storefrontLivePositions,type StorefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';
import {saveStorefront} from './storefront-settings';
import StorefrontBrand from './StorefrontBrand';

export default function StorefrontEditor({sellerId,username,bannerUrl,settings,livePosition,layoutAvailable=true,officialPreview=false}:{sellerId:string;username:string;bannerUrl:string|null;settings:StorefrontSettings;livePosition:StorefrontLivePosition;layoutAvailable?:boolean;officialPreview?:boolean}){
  const router=useRouter();
  const chooser=useRef<HTMLInputElement>(null);
  const [draft,setDraft]=useState(settings);
  const [photoPreview,setPhotoPreview]=useState<string|null>(null);
  useEffect(()=>()=>{if(photoPreview) URL.revokeObjectURL(photoPreview);},[photoPreview]);
  const [storedBanner,setStoredBanner]=useState(settings.store_banner_path);
  const [removeBanner,setRemoveBanner]=useState(false);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const file=chooser.current?.files?.[0];
    let banner=removeBanner?null:storedBanner;
    setBusy(true);
    setNote('');
    try{
      if(file){
        const ext=storefrontImageExtensions[file.type];
        if(!ext||file.size>8*1024*1024) throw new Error('Choose a JPG, PNG, or WebP image up to 8 MB.');
        banner=sellerId+'/storefront/'+crypto.randomUUID()+'.'+ext;
        const uploaded=await browserDb().storage.from('sneaker-photos').upload(banner,file,{contentType:file.type,upsert:false});
        if(uploaded.error) throw new Error('The banner could not be uploaded.');
      }
      const result=await saveStorefront({
        store_name:fields.get('store_name'),store_tagline:fields.get('store_tagline'),
        store_accent:fields.get('store_accent'),store_banner_path:banner,bio:fields.get('bio'),
        store_live_position:layoutAvailable?fields.get('store_live_position'):undefined,
      });
      if(result.error) throw new Error(result.error);
      setStoredBanner(banner);
      setRemoveBanner(false);
      setPhotoPreview(null);
      if(chooser.current) chooser.current.value='';
      setNote('Storefront saved.');
      router.refresh();
    }catch(error){
      setNote(error instanceof Error?error.message:'Your storefront could not be saved.');
    }finally{
      setBusy(false);
    }
  }

  return <section id="customize-storefront" className="panel" aria-labelledby="shop-editor-title">
    <h2 id="shop-editor-title">Edit shop</h2>
    <p className="muted text-sm">Customize your public shop. Your listings and checkout are unchanged.</p>
    <form onSubmit={save} className="mt-3 space-y-3">
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label>{officialPreview?'Independent shop name':'Shop name'}<input name="store_name" maxLength={60} value={draft.store_name??''} onChange={event=>setDraft({...draft,store_name:event.target.value})}/></label>
        <label>Tagline<input name="store_tagline" maxLength={120} value={draft.store_tagline??''} onChange={event=>setDraft({...draft,store_tagline:event.target.value})}/></label>
        <label>Accent color<select name="store_accent" value={draft.store_accent??'blue'} onChange={event=>{const value=event.target.value;if(Object.hasOwn(storefrontAccents,value))setDraft({...draft,store_accent:value as StorefrontSettings['store_accent']});}}>
          {Object.entries(storefrontAccents).map(([key,accent])=><option key={key} value={key}>{accent.name}</option>)}
        </select></label>
        <label>Banner photo<input ref={chooser} type="file" accept="image/jpeg,image/png,image/webp"
          onChange={event=>{
            const file=event.target.files?.[0];
            setRemoveBanner(false);
            setPhotoPreview(file&&storefrontImageExtensions[file.type]&&file.size<=8*1024*1024?URL.createObjectURL(file):null);
          }}/>{storedBanner&&!removeBanner&&<span className="muted">Banner uploaded</span>}</label>
        {storedBanner&&<label className="flex items-center gap-2"><input className="size-5" type="checkbox" checked={removeBanner} onChange={event=>{
          setRemoveBanner(event.target.checked);
          if(event.target.checked&&chooser.current){chooser.current.value='';setPhotoPreview(null);}
        }}/> Remove custom banner</label>}
        {layoutAvailable&&<label>Live video placement
          <select name="store_live_position" defaultValue={livePosition}>
            {storefrontLivePositions.map(value=><option key={value} value={value}>{storefrontLiveLabels[value]}</option>)}
          </select>
        </label>}
        <label className="sm:col-span-2">{officialPreview?'About the independent shop':'About the shop'}<textarea name="bio" maxLength={500} rows={3} value={draft.bio??''} onChange={event=>setDraft({...draft,bio:event.target.value})}/></label>
      </fieldset>
      <section aria-label="Buyer preview" className="space-y-2">
        <h2>Buyer preview</h2>
        <StorefrontBrand shop={officialPreview?{...draft,store_name:'SoldKicks Official',store_tagline:draft.store_tagline?.trim()||'Sneakers from the SoldKicks team.',bio:null}:draft} username={username} banner={removeBanner?null:photoPreview??bannerUrl} preview hideHandle={officialPreview}/>
      </section>
      <button type="submit" className="primary" disabled={busy}>{busy?'Saving…':'Save storefront'}</button>
      <p role="status">{note}</p>
    </form>
  </section>;
}
