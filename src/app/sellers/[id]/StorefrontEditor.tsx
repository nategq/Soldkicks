'use client';

import {useEffect,useRef,useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import {browserDb} from '@/lib/browser';
import {storefrontAccents,storefrontImageExtensions,storefrontLiveLabels,storefrontLivePositions,type StorefrontLivePosition,type StorefrontSettings} from '@/lib/storefront';
import {saveStorefront} from './storefront-settings';
import StorefrontBrand from './StorefrontBrand';
import StorefrontBoutiqueFields from './StorefrontBoutiqueFields';
import type {BoutiqueSettings} from '@/lib/storefront-boutique';
import styles from './StorefrontHome.module.css';

export default function StorefrontEditor({sellerId,username,bannerUrl,settings,livePosition,layoutAvailable=true,officialPreview=false,boutiqueAvailable=false,avatarUrl=null,wallpaperUrl=null}:{sellerId:string;username:string;bannerUrl:string|null;settings:StorefrontSettings&BoutiqueSettings;livePosition:StorefrontLivePosition;layoutAvailable?:boolean;officialPreview?:boolean;boutiqueAvailable?:boolean;avatarUrl?:string|null;wallpaperUrl?:string|null}){
  const router=useRouter();
  const chooser=useRef<HTMLInputElement>(null);
  const [draft,setDraft]=useState(settings);
  const [photoPreview,setPhotoPreview]=useState<string|null>(null);
  useEffect(()=>()=>{if(photoPreview) URL.revokeObjectURL(photoPreview);},[photoPreview]);
  const [storedBanner,setStoredBanner]=useState(settings.store_banner_path);
  const [removeBanner,setRemoveBanner]=useState(false);
  const [avatarPreview,setAvatarPreview]=useState<string|null>(null);
  const [wallpaperPreview,setWallpaperPreview]=useState<string|null>(null);
  useEffect(()=>()=>{if(avatarPreview)URL.revokeObjectURL(avatarPreview);},[avatarPreview]);
  useEffect(()=>()=>{if(wallpaperPreview)URL.revokeObjectURL(wallpaperPreview);},[wallpaperPreview]);
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');

  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    const file=chooser.current?.files?.[0];
    let banner=removeBanner?null:storedBanner;
    const newUploads:string[]=[];
    let attemptedSave=false;
    setBusy(true);
    setNote('');
    try{
      const upload=async(input:FormDataEntryValue|undefined|null,label:string)=>{
        if(!(input instanceof File)||!input.name)return null;
        const ext=storefrontImageExtensions[input.type];
        if(!ext||input.size<1||input.size>8*1024*1024) throw new Error('Choose a JPG, PNG, or WebP image up to 8 MB.');
        const path=sellerId+'/storefront/'+crypto.randomUUID()+'.'+ext;
        const uploaded=await browserDb().storage.from('sneaker-photos').upload(path,input,{contentType:input.type,upsert:false});
        if(uploaded.error) throw new Error('The '+label+' could not be uploaded.');
        newUploads.push(path);
        return path;
      };
      if(file)banner=await upload(file,'banner');
      const boutique=boutiqueAvailable&&!officialPreview;
      const avatar=boutique?await upload(fields.get('boutique_avatar'),'store logo')??draft.store_avatar_path??null:undefined;
      const wallpaper=boutique?await upload(fields.get('boutique_wallpaper'),'wallpaper')??draft.store_wallpaper_path??null:undefined;
      attemptedSave=true;
      const result=await saveStorefront({
        store_name:fields.get('store_name'),store_tagline:fields.get('store_tagline'),
        store_accent:fields.get('store_accent'),store_banner_path:banner,bio:fields.get('bio'),
        store_live_position:layoutAvailable?fields.get('store_live_position'):undefined,
        ...(boutique?{
          store_avatar_path:avatar,store_wallpaper_path:wallpaper,
          store_background_color:draft.store_background_color??null,store_custom_accent:draft.store_custom_accent??null,
          store_boutique_layout:draft.store_boutique_layout??'standard',store_social_links:draft.store_social_links??null,
        }:{}),
      });
      if(result.error) throw new Error(result.error);
      newUploads.length=0;
      setStoredBanner(banner);
      if(boutique){
        setDraft(current=>({...current,store_avatar_path:avatar,store_wallpaper_path:wallpaper}));
        setAvatarPreview(null);
        setWallpaperPreview(null);
        const formElement=chooser.current?.form;
        for(const inputName of ['boutique_avatar','boutique_wallpaper']){
          const input=formElement?.elements.namedItem(inputName);
          if(input instanceof HTMLInputElement)input.value='';
        }
      }
      setRemoveBanner(false);
      setPhotoPreview(null);
      if(chooser.current) chooser.current.value='';
      setNote('Storefront saved.');
      router.refresh();
    }catch(error){
      if(!attemptedSave&&newUploads.length)await browserDb().storage.from('sneaker-photos').remove(newUploads).catch(()=>null);
      setNote(error instanceof Error?error.message:'Your storefront could not be saved.');
    }finally{
      setBusy(false);
    }
  }

  return <section id="customize-storefront" className="panel" aria-labelledby="shop-editor-title">
    <h2 id="shop-editor-title">{officialPreview?'Edit shop':'Edit My Storefront'}</h2>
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
      {boutiqueAvailable&&!officialPreview&&<StorefrontBoutiqueFields draft={draft} patch={values=>setDraft(current=>({...current,...values}))}
        busy={busy} avatarPreview={avatarPreview} wallpaperPreview={wallpaperPreview}
        onAvatar={setAvatarPreview} onWallpaper={setWallpaperPreview}/>}
      <section aria-label="Buyer preview" className="space-y-2">
        <h2>Buyer preview</h2>
        <div className={boutiqueAvailable&&!officialPreview?styles.boutiqueShell:undefined}
          style={boutiqueAvailable&&!officialPreview?{backgroundColor:`color-mix(in srgb, ${draft.store_background_color??'#0a0e16'} 18%, #080b10)`}:undefined}>
          {!officialPreview&&(wallpaperPreview||draft.store_wallpaper_path&&wallpaperUrl)&&<div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 rounded-[inherit] bg-cover opacity-[.13]"
            style={{backgroundImage:`url("${wallpaperPreview??wallpaperUrl}")`}}/>}
          <StorefrontBrand shop={officialPreview?{...draft,store_name:'SoldKicks Official',store_tagline:draft.store_tagline?.trim()||'Sneakers from the SoldKicks team.',bio:null}:draft}
            username={username} banner={removeBanner?null:photoPreview??bannerUrl}
            avatar={officialPreview?null:avatarPreview??(draft.store_avatar_path?avatarUrl:null)} preview hideHandle={officialPreview}/>
        </div>
      </section>
      <button type="submit" className="primary" disabled={busy}>{busy?'Saving…':'Save storefront'}</button>
      <p role="status">{note}</p>
    </form>
  </section>;
}
