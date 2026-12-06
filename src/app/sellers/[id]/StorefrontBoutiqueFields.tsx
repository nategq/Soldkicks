import {boutiqueColor,boutiqueLayout,boutiqueLayoutLabels,boutiqueLayouts,storefrontSocialHosts,type BoutiqueSettings,type StorefrontSocial} from '@/lib/storefront-boutique';
import {storefrontImageExtensions} from '@/lib/storefront';

type FieldsProps={
  draft:BoutiqueSettings;
  patch:(values:Partial<BoutiqueSettings>)=>void;
  busy:boolean;
  avatarPreview:string|null;
  wallpaperPreview:string|null;
  onAvatar:(value:string|null)=>void;
  onWallpaper:(value:string|null)=>void;
};

const media=['avatar','wallpaper'] as const;
const colors=[
  {key:'store_background_color',label:'Shop background color',defaultColor:'#0a0e16'},
  {key:'store_custom_accent',label:'Custom accent color',defaultColor:'#006bb6'},
] as const;

function preview(file:File|undefined){
  return file&&storefrontImageExtensions[file.type]&&file.size>0&&file.size<=8*1024*1024?URL.createObjectURL(file):null;
}

export default function StorefrontBoutiqueFields({draft,patch,busy,avatarPreview,wallpaperPreview,onAvatar,onWallpaper}:FieldsProps){
  return <fieldset disabled={busy} className="grid min-w-0 gap-3 rounded-lg border border-zinc-700 p-3 sm:grid-cols-2">
    <legend className="px-1 font-semibold">Boutique Mode</legend>
    <p className="muted text-sm sm:col-span-2">These settings only change your public storefront. SoldKicks navigation, checkout and Buyer Protection stay in place.</p>
    <label className="min-w-0 sm:col-span-2">Storefront layout
      <select value={draft.store_boutique_layout??'standard'} onChange={event=>patch({store_boutique_layout:boutiqueLayout(event.target.value)})}>
        {boutiqueLayouts.map(value=><option key={value} value={value}>{boutiqueLayoutLabels[value]}</option>)}
      </select>
    </label>
    {media.map(kind=>{
      const isAvatar=kind==='avatar';
      const key=isAvatar?'store_avatar_path':'store_wallpaper_path';
      const label=isAvatar?'Store logo or avatar':'Shop wallpaper';
      const onPreview=isAvatar?onAvatar:onWallpaper;
      const displayed=isAvatar?avatarPreview:wallpaperPreview;
      const fieldId='boutique_'+kind;
      return <div className="min-w-0 space-y-1" key={kind}>
        <label htmlFor={fieldId}>{label}</label>
        <input className="w-full min-w-0" id={fieldId} name={fieldId} type="file" accept="image/jpeg,image/png,image/webp"
          onChange={event=>onPreview(preview(event.target.files?.[0]))}/>
        {(draft[key]||displayed)&&<button type="button" className="min-h-11" onClick={()=>{
          const input=document.getElementById(fieldId);
          if(input instanceof HTMLInputElement)input.value='';
          patch({[key]:null});onPreview(null);
        }}>Remove {isAvatar?'logo':'wallpaper'}</button>}
      </div>;
    })}
    {colors.map(({key,label,defaultColor})=><div key={key} className="min-w-0 space-y-1">
      <label className="flex items-center gap-2">{label}
        <input type="color" className="!w-14 !p-1" value={boutiqueColor(draft[key])??defaultColor}
          onChange={event=>patch({[key]:boutiqueColor(event.target.value)})}/>
      </label>
      {draft[key]&&<button type="button" className="min-h-11" onClick={()=>patch({[key]:null})}>Reset color</button>}
    </div>)}
    <p className="muted text-xs sm:col-span-2">JPG, PNG or WebP, up to 8 MB each. A dark overlay keeps shop text readable.</p>
    {(Object.keys(storefrontSocialHosts) as StorefrontSocial[]).map(network=><label key={network} className="min-w-0">{network} profile link
      <input type="url" value={draft.store_social_links?.[network]??''} maxLength={200} placeholder="https://…"
        onChange={event=>patch({store_social_links:{...draft.store_social_links,[network]:event.target.value}})}/>
    </label>)}
  </fieldset>;
}
