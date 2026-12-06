'use client';
import ListingVariantRows from '@/components/ListingVariantRows';
import {readAdditionalListingVariants} from '@/lib/listing-variant-input';
import {useRef,useState,useEffect,type FormEvent,type ReactNode} from 'react';
import Image from 'next/image';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {DropshipFields,DropshipMargin} from '@/components/DropshipFields';
import FootwearSizingField from '@/components/FootwearSizingField';
import PhotoLibrary from '@/components/PhotoLibrary';
import {listingPhotoCount,type LibraryPhoto} from '@/lib/listing-photos';
import {browserDb} from '@/lib/browser';
import {attachListingShipping,defaultShippingPresets,deliveryPresets,dispatchPresets,draftPairDescription,parseShippingPreset,type ShippingPresets} from '@/lib/seller-listing-presets';
import {descriptionLimits,formatListingDescription} from '@/lib/structured-listing-description';
import {boxLabels,boxes,brands,colors,conditionLabels,conditions,dollars,send,sizeRanges,sizeSystems,type SizeSystem} from '@/lib/market';

import SmartScan from '@/components/SmartScan';
import SharedScanner from '@/app/scan/scanner';
import ReferencePhotoCredit from '@/components/ReferencePhotoCredit';
import type {SmartScanResult,SneakerDetails} from '@/lib/smartscan';
import AuctionTimingFields from './AuctionTimingFields';
import {readAuctionTiming} from './auction-timing';
import {previewSellerPayout} from '@/lib/seller-payout-preview';
import {isListingPhotoSlotRequired,listingPhotoSlots,listingBGradePrefix,type ListingPhotoSlot,type ListingPhotoSlots} from '@/lib/listing-photo-slots';

type SlotSelections=Partial<Record<ListingPhotoSlot,File|string>>;
const wearLevels=['Light wear','Moderate wear','Heavy wear'] as const;
const photoAccept='image/jpeg,image/png,image/webp';
function ListingStep({number,title}:{number:number;title:string}){
  return <h2 className="!text-base sm:col-span-2 mt-3 border-t border-[#006BB6]/45 pt-3"><span className="text-[#F58426]">Step {number} of 5</span> · {title}</h2>;
}
function ListingPayout({price,auction}:{price:string;auction:boolean}){
  const quote=previewSellerPayout(price);
  return <div className="mt-2 rounded-xl border border-[#006BB6]/45 bg-zinc-950/60 p-3 text-sm" aria-live="polite">
    <p className="font-semibold">Estimated payout {auction?'at the starting bid':'at your asking price'}</p>
    {quote?<dl className="mt-1 space-y-1">
      <div className="flex flex-wrap justify-between gap-1"><dt>SoldKicks marketplace fee ({quote.feePercent}%)</dt><dd>−{dollars(quote.platformFeeCents)}</dd></div>
      <div className="flex flex-wrap justify-between gap-1 font-semibold"><dt>Before Stripe processing</dt><dd>{dollars(quote.payoutBeforeProcessingCents)}</dd></div>
    </dl>:<p className="muted">Enter an amount to see the 7% marketplace fee and your estimate.</p>}
    <p className="muted mt-1 text-xs">Standard Stripe processing fees are separate. {auction?'Actual proceeds depend on the winning bid.':'This is an estimate, not a guaranteed deposit.'}</p>
  </div>;
}

const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};

type StudioOptions={
  getVideoSource?:()=>HTMLVideoElement|null;
  onScannerClose:()=>void;
  auctionAction?:(match:SmartScanResult,close:()=>void)=>ReactNode;
  canPin:boolean;
  pin:(id:string,priceCents:number,seconds:number|null)=>Promise<void>;
};

export default function ListingForm({sellerId,studio,onMarketplacePosted,initialMatch,variantsEnabled=false,guided=false}:{sellerId:string;studio?:StudioOptions;onMarketplacePosted?:(id:string)=>void;initialMatch?:SneakerDetails;variantsEnabled?:boolean;guided?:boolean}){
  const suggestedBrand=initialMatch?.brand
    ?brands.find(value=>value.toLowerCase()===initialMatch.brand?.trim().toLowerCase())??'Other Sneaker'
    :'';
  const router=useRouter();
  const [showForm,setShowForm]=useState(!studio);
  const [detected,setDetected]=useState<SmartScanResult|null>(null);
  const [scanNotice,setScanNotice]=useState('');
  const [savedId,setSavedId]=useState<string|null>(null);
  const [duration,setDuration]=useState('30');
  const [pinned,setPinned]=useState(false);
  const [customBrand,setCustomBrand]=useState(suggestedBrand==='Other Sneaker'?initialMatch?.brand??'':'');
  const [model,setModel]=useState(initialMatch?.model??'');
  const [sku,setSku]=useState(initialMatch?.styleCode??'');
  const [colorway,setColorway]=useState(initialMatch?.colorway??'');
  const [description,setDescription]=useState(initialMatch?.description??'');
  const [included,setIncluded]=useState('');
  const [flaws,setFlaws]=useState('');
  const [noLid,setNoLid]=useState(false);
  const [referenceDisclaimer,setReferenceDisclaimer]=useState(false);
  const formRef=useRef<HTMLFormElement>(null);
  const [files,setFiles]=useState<File[]>([]);
  const [previews,setPreviews]=useState<string[]>([]);
  useEffect(()=>{
    const urls=files.map(file=>URL.createObjectURL(file));
    // Object URLs are browser resources; publish them after the effect completes.
    const timer=window.setTimeout(()=>setPreviews(urls),0);
    return ()=>{window.clearTimeout(timer);urls.forEach(url=>URL.revokeObjectURL(url));};
  },[files]);
  const [brand,setBrand]=useState(suggestedBrand);
  const [mainColor,setMainColor]=useState('');
  const [condition,setCondition]=useState('');
  const [bGrade,setBGrade]=useState(false);
  const [wear,setWear]=useState<(typeof wearLevels)[number]>();
  const [youth,setYouth]=useState(false);
  const [slots,setSlots]=useState<SlotSelections>({});
  const [photoNote,setPhotoNote]=useState('');
  const [boxStatus,setBoxStatus]=useState<string>('Not specified');
  const [extras,setExtras]=useState<string[]>([]);
  const [shipping,setShipping]=useState<ShippingPresets>(defaultShippingPresets);
  const [presetStatus,setPresetStatus]=useState('');
  const [savingPreset,setSavingPreset]=useState(false);
  const shippingChanged=useRef(false);
  useEffect(()=>{
    let active=true;
    void (async()=>{
      try{
        const {data}=await browserDb().from('seller_listing_shipping_preferences').select('dispatch,delivery')
          .eq('user_id',sellerId).maybeSingle();
        const saved=parseShippingPreset(data?.dispatch,data?.delivery);
        if(active&&!shippingChanged.current&&saved)setShipping(saved);
      }catch{/* Continue with the default if this Preview has no settings storage. */}
    })();
    return ()=>{active=false;};
  },[sellerId]);
  async function saveShippingPreset(){
    setSavingPreset(true);setPresetStatus('');
    try{
      const {error}=await browserDb().from('seller_listing_shipping_preferences').upsert({user_id:sellerId,...shipping});
      if(error)throw error;
      setPresetStatus('Saved to your SoldKicks account.');
    }catch{setPresetStatus('Could not save this preset. Your current listing choices are still here.');}
    finally{setSavingPreset(false);}
  }
  const [referenceBusy,setReferenceBusy]=useState(false);
  const [referenceAdded,setReferenceAdded]=useState(false);
  const [sizeSystem,setSizeSystem]=useState<SizeSystem>('US');
  const {min,max}=guided&&youth?{min:3.5,max:7}:sizeRanges[sizeSystem];
  const sizes=Array.from({length:(max-min)*2+1},(_,index)=>min+index*.5);
  const [destination,setDestination]=useState('marketplace');
  const [marketMode,setMarketMode]=useState<'buy_now'|'timed_auction'>('buy_now');
  const mode=(studio||destination==='live')?'live_auction':marketMode;
  const [scheduleSaved,setScheduleSaved]=useState<string|null>(null);
  const [isScheduled,setIsScheduled]=useState(false);
  const [dropship,setDropship]=useState(false);
  const [salePrice,setSalePrice]=useState('');
  const [supplierCost,setSupplierCost]=useState('');
  const [busy,setBusy]=useState(false);
  const [note,setNote]=useState('');
  const [paths,setPaths]=useState<string[]>([]);
  const [libraryOpen,setLibraryOpen]=useState(false);
  const [selectedPhotos,setSelectedPhotos]=useState<LibraryPhoto[]>([]);
  const photoCount=files.length+selectedPhotos.length;
  const activeSlots=Object.fromEntries(Object.entries(slots).filter(([,value])=>
    typeof value==='string'?selectedPhotos.some(photo=>photo.path===value):files.includes(value))) as SlotSelections;
  function assignPhoto(slot:ListingPhotoSlot,value?:File|string){
    setSlots(current=>{
      const next={...current};
      for(const key of Object.keys(next) as ListingPhotoSlot[]){
        if(key===slot||next[key]===value)delete next[key];
      }
      if(value)next[slot]=value;
      return next;
    });
  }
  function uploadSlot(slot:ListingPhotoSlot,file?:File){
    if(!file)return;
    const previous=activeSlots[slot];
    const replace=previous instanceof File;
    if(!extensions[file.type]||file.size===0||file.size>8388608||(!replace&&photoCount>=listingPhotoCount.max)){
      setPhotoNote('Choose a JPG, PNG or WebP up to 8 MB, within the eight-photo limit.');
      return;
    }
    setFiles(current=>[...current.filter(item=>item!==previous),file]);
    setPaths([]);
    assignPhoto(slot,file);
    setPhotoNote('');
  }
  function togglePhoto(photo:LibraryPhoto){
    setSelectedPhotos(current=>current.some(item=>item.path===photo.path)
      ?current.filter(item=>item.path!==photo.path)
      :[...current,photo]);
  }
  function choose(values:FileList|null){
    const next=Array.from(values??[]);
    if((guided?files.length:0)+next.length+selectedPhotos.length>listingPhotoCount.max||next.some(file=>!extensions[file.type]||file.size===0||file.size>8388608)){
      setNote(`Choose up to ${listingPhotoCount.max} JPG, PNG, or WebP photos, each no larger than 8 MB.`);
      return;
    }
    setPaths([]);
    setFiles(guided?[...files,...next]:next);
    setNote('');
  }
  function applyScan(result:SmartScanResult,photo?:File){
    setDetected(result);setReferenceAdded(false);
    setShowForm(true);
    if(result.brand){
      const normalized=result.brand.trim().toLowerCase().replace(/^air jordan$|^nike jordan$/,'jordan');
      const known=brands.find(value=>value.toLowerCase()===normalized);
      setBrand(known??'Other Sneaker');
      setCustomBrand(known?'':result.brand);
    }
    const colorText=(result.colorway??'').trim().toLowerCase().replace(/\bgrey\b/g,'gray');
    const color=colors.find(c=>c.toLowerCase()===colorText)||colorText.split(/[ /,;-]+/).map(word=>colors.find(c=>c.toLowerCase()===word)).find(Boolean);
    setMainColor(color??'Other');
    if(result.model)setModel(result.model);
    if(result.styleCode)setSku(result.styleCode);
    if(result.colorway)setColorway(current=>current||result.colorway!.slice(0,descriptionLimits.colorway));
    setDescription(current=>current||(result.description??draftPairDescription({
      brand:result.brand??'',model:result.model??'',colorway:result.colorway??'',sku:result.styleCode??'',
    })).slice(0,descriptionLimits.about));
    const photoFits=Boolean(photo&&extensions[photo.type]&&photo.size>0&&photo.size<=8388608);
    if(photo&&photoFits&&photoCount<listingPhotoCount.max){setFiles(current=>[...current,photo]);setPaths([]);}
    setScanNotice(photo&&!photoFits?'Sneaker matched — details filled. Choose a JPG, PNG, or WebP listing photo no larger than 8 MB.'
      :photo?(photoCount<listingPhotoCount.max?'Sneaker matched — details filled and photo attached.':'Sneaker matched — photo queue is full; remove a photo to add another.')
        :'Sneaker matched — review suggested details and add a sneaker photo.');
  }

  async function addReference(){
    if(!detected?.referencePhotoUrl||detected.referencePhotoUrl.startsWith('/catalog/references/')||referenceBusy||referenceAdded||photoCount>=listingPhotoCount.max)return;
    setReferenceBusy(true);
    try{
      const response=await fetch(detected.referencePhotoUrl);
      if(!response.ok)throw new Error('Reference photo unavailable');
      const blob=await response.blob();
      if(!extensions[blob.type]||blob.size>8388608)throw new Error('Invalid reference photo');
      setFiles(current=>[...current,new File([blob],'catalog-reference.'+extensions[blob.type],{type:blob.type})]);
      setPaths([]);setReferenceAdded(true);
      setReferenceDisclaimer(true);
    }catch(error){setNote(error instanceof Error?error.message:'Reference photo unavailable');}
    finally{setReferenceBusy(false);}
  }

  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(!savedId&&((!guided&&photoCount<listingPhotoCount.min)||photoCount>listingPhotoCount.max)){
      setNote(`Choose ${listingPhotoCount.min}–${listingPhotoCount.max} photos.`);
      return;
    }
    if(guided&&!savedId){
      const missing=listingPhotoSlots.filter(slot=>isListingPhotoSlotRequired(slot.id,condition,bGrade?'b-grade':undefined)&&!activeSlots[slot.id]);
      if(missing.length){
        const message='Add the required photos: '+missing.map(slot=>slot.label).join(', ')+'.';
        setPhotoNote(message);setNote(message);
        document.getElementById('seller-photo-'+missing[0].id)?.focus();
        return;
      }
      if(condition==='Pre-Owned'&&!wear){setNote('Select the wear level for this pre-owned pair.');document.getElementById('seller-wear-0')?.focus();return;}
      if((bGrade||condition==='Pre-Owned')&&!flaws.trim()){setNote('Describe the flaw or wear before publishing.');return;}
    }
    const queueOnly=Boolean(studio&&(event.nativeEvent as SubmitEvent).submitter?.getAttribute('value')==='save-live-queue');
    if(busy||referenceBusy||pinned||studio&&!queueOnly&&!studio.canPin)return;
    const form=new FormData(event.currentTarget);
    const text=(key:string)=>String(form.get(key)??'');
    const cents=(key:string)=>Math.round(Number(text(key))*100);
    const timing=mode==='timed_auction'?readAuctionTiming(form):null;
    if(timing?.error){
      setNote(timing.error);
      return;
    }
    const supplierListing=dropship&&mode==='buy_now';
    const about=referenceDisclaimer
      ?((description.trim().slice(0,914)+'\n\nIncludes catalog reference photo; not a photograph of the actual item.').trim())
      :description;
    const boxContents=[boxStatus==='OG All'?(guided&&noLid?'Original box (missing lid)':'Original box'):'',...extras,included].filter(Boolean).join(' · ');
    const flawText=guided?[bGrade?listingBGradePrefix:'',condition==='Pre-Owned'&&wear?'Wear level: '+wear+'.':'',flaws].filter(Boolean).join(' '):flaws;
    const formatted=formatListingDescription({colorway,about,included:boxContents,flaws:flawText,noLid:guided?boxStatus==='OG All'&&noLid:condition==='Deadstock'&&noLid});
    const publicDescription=supplierListing?formatted:attachListingShipping(formatted,shipping);
    if(supplierListing&&Number(text('shipping_min_days'))>Number(text('shipping_max_days'))){
      setNote('The minimum shipping time cannot exceed the maximum.');
      return;
    }
    setBusy(true);
    setNote('');
    try{
      const useVariants=variantsEnabled&&!studio&&!supplierListing&&mode==='buy_now'&&!youth;
      const extra=useVariants?readAdditionalListingVariants(form,{system:sizeSystem,footwear:text('footwear_sizing')}):[];
      const units=useVariants?Number(text('initial_variant_units')):1;
      const variants=useVariants&&(extra.length||units>1)?[
        {us_size:Number(text('size')),size_system:sizeSystem,footwear_sizing:text('footwear_sizing'),price_cents:cents('price'),available_units:units},
        ...extra,
      ]:undefined;
      let id=savedId;
      if(!id){
        const uploaded=[...paths];
        const storage=browserDb().storage.from('sneaker-photos');
        for(const file of files.slice(uploaded.length)){
          const path=sellerId+'/'+crypto.randomUUID()+'.'+extensions[file.type];
          const {error}=await storage.upload(path,file,{contentType:file.type,upsert:false});
          if(error) throw error;
          uploaded.push(path);
          setPaths([...uploaded]);
        }
        const photoSlots:ListingPhotoSlots={};
        if(guided)for(const {id:slot} of listingPhotoSlots){
          const item=activeSlots[slot];
          if(item)photoSlots[slot]=typeof item==='string'?item:uploaded[files.indexOf(item)];
        }
        const photoPaths=[...new Set([
          ...(guided?listingPhotoSlots.flatMap(({id:slot})=>photoSlots[slot]?[photoSlots[slot]]:[]):[]),
          ...selectedPhotos.map(photo=>photo.path),...uploaded,
        ])];
        const created=await send('listings',{
          brand:brand==='Other Sneaker'?text('custom_brand'):brand,
          model_name:text('model_name'),style_code_sku:text('sku'),
          size_system:sizeSystem,us_size:Number(text('size')),footwear_sizing:guided&&youth?null:text('footwear_sizing'),...(guided&&youth?{footwear_category:'kids'}:{}),main_color:text('color'),
          condition:text('condition'),box_status:text('box'),listing_type:mode,price_cents:mode==='live_auction'&&!studio?undefined:cents('price'),description:publicDescription,
          photos:photoPaths,
           ...(guided?{photo_slots:photoSlots,...(bGrade?{listing_condition_detail:'b-grade'}:{})}:{}),
          authenticity_attested:form.get('authenticity')==='on',
          ...(variants?{variants}:{}),
          ...(supplierListing?{dropship:{
            supplier_name:text('supplier_name').trim(),
            supplier_url:text('supplier_url').trim()||undefined,
            supplier_sku:text('supplier_sku').trim(),
            supplier_cost_cents:cents('supplier_cost'),
            shipping_min_days:Number(text('shipping_min_days')),
            shipping_max_days:Number(text('shipping_max_days')),
          }}:{}),
          ...(detected?{scan_memory:{embedding:detected.embedding,colorway:detected.colorway??undefined,retailPrice:detected.styleCode?.toUpperCase()===text('sku').trim().toUpperCase()?detected.retailPrice??undefined:undefined}}:{}),
          ...timing?.payload,
        });
        id=created.id as string;
        if(studio)setSavedId(id);
      }
      if(studio&&queueOnly){
        setPinned(true);
        setNote('Sneaker saved to your live queue. Select it in Studio when you are ready to pin it.');
      }else if(studio){
        await studio.pin(id,cents('price'),duration==='open'?null:Number(duration));
        setPinned(true);
        setNote('Sneaker pinned and flash bid started.');
      }else if(onMarketplacePosted) onMarketplacePosted(id);
      else if(timing?.payload?.publish_at)setScheduleSaved(timing.payload.publish_at);
      else if(mode==='timed_auction')router.push('/sellers/'+sellerId+'?listing='+encodeURIComponent(id));
      else router.push(mode==='live_auction'?'/sell/studio':'/#sneaker-feed');
    }catch(error){setNote((error as Error).message);}
    finally{setBusy(false);}
  }
  function manualEntry(photo?:File){
    if(photo&&photoCount<listingPhotoCount.max){setFiles(current=>[...current,photo]);setPaths([]);}else if(photo){setNote('Photo queue is full (8 photos). Remove a photo before scanning again.');}
    if(showForm)formRef.current?.querySelector('select')?.focus();
    setShowForm(true);
  }

  const renderPhotoPicker=()=> <>
    <label className="rounded-xl border border-dashed border-zinc-600 p-4 sm:col-span-2" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!busy)choose(e.dataTransfer.files);}}>
      {guided?'Add extra sneaker photos':<>Drop {listingPhotoCount.min}–{listingPhotoCount.max} sneaker photos here, or select files</>}
      <span className="muted text-sm">Show the actual pair. Add side, heel, sole, size-tag and box-label photos where available.</span>
      <input className="min-w-0" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e=>{choose(e.target.files);e.target.value='';}}/>
      <span className="muted">{files.length} uploads selected</span>
    </label>
    <div className="space-y-2 sm:col-span-2">
      <button type="button" aria-expanded={libraryOpen} onClick={()=>setLibraryOpen(value=>!value)}>My Photo Library</button>
      <p role="status">{photoCount} of {listingPhotoCount.max} photos selected</p>
      {previews.length>0&&<ul aria-label="Selected sneaker photos" className="flex flex-wrap gap-2">
        {previews.map((url,index)=><li key={url}><button type="button" aria-label={'Remove photo '+(index+1)} onClick={()=>{setFiles(current=>current.filter((_,i)=>i!==index));setPaths([]);}}><Image unoptimized src={url} width={80} height={80} alt={'Sneaker photo '+(index+1)} className="aspect-square rounded object-cover"/>Remove</button></li>)}
      </ul>}
      {selectedPhotos.length>0&&<ul aria-label="Selected library photos" className="flex flex-wrap gap-2">
        {selectedPhotos.map((photo,index)=><li key={photo.path}>
          <button type="button" aria-label={'Remove selected library photo '+(index+1)} onClick={()=>togglePhoto(photo)}>
            <Image unoptimized src={photo.url} width={56} height={56} alt="" className="aspect-square rounded object-cover"/>
            Remove
          </button>
        </li>)}
      </ul>}
    </div>
    {libraryOpen&&<PhotoLibrary selected={selectedPhotos} onToggle={togglePhoto}
      onHide={path=>setSelectedPhotos(current=>current.filter(photo=>photo.path!==path))}
      full={photoCount>=listingPhotoCount.max} disabled={busy||Boolean(savedId)}/>}
  </>;

  if(scheduleSaved) return <section className="panel space-y-3" aria-label="Scheduled listing">
    <p role="status" className="font-bold">Bidding scheduled</p>
    <p>Your listing will open for bids on <time dateTime={scheduleSaved}>{new Date(scheduleSaved).toLocaleString()}</time>.</p>
    <Link href="/sell?view=listings" className="button primary">My Listings</Link>
  </section>;

  return <div className="space-y-4">
    {initialMatch&&<p className="panel text-sm">Product details prefilled. Check the details and add your own listing photos, size, condition, and price.</p>}
    {!studio?<SmartScan onMatch={applyScan} onManual={manualEntry} disabled={busy||Boolean(savedId)}/>:<>
      {studio.getVideoSource&&<SharedScanner autoStart getVideoSource={studio.getVideoSource}
        onCameraClose={studio.onScannerClose} submitContextActions={(match,photo)=><>
          <button type="button" className="button min-h-11" disabled={busy||Boolean(savedId)}
            onClick={()=>{applyScan(match,photo);studio.onScannerClose();}}>Use for Live Queue</button>
          {studio.auctionAction?.(match,studio.onScannerClose)}
        </>}/>}
      <button type="button" disabled={busy||Boolean(savedId)} onClick={()=>manualEntry()}>Manual Entry</button>
    </>}
    {pinned&&<div className="panel space-y-2"><p role="status">{note}</p>
      <button type="button" onClick={()=>{setSavedId(null);setPinned(false);setFiles([]);setPaths([]);setDetected(null);setSelectedPhotos([]);setLibraryOpen(false);
        setBrand('');setMainColor('');setCustomBrand('');setModel('');setSku('');setDescription('');setNote('');setShowForm(false);}}>Scan another sneaker</button>
    </div>}
    {showForm&&!pinned&&<form ref={formRef} onSubmit={submit} className="panel">
    <fieldset disabled={busy||Boolean(savedId)} className="grid min-w-0 grid-cols-1 gap-2 sm:gap-4 sm:grid-cols-2">
    {guided&&<>
      <ListingStep number={1} title="Add your photos"/>
      <p className="muted text-sm sm:col-span-2">Use distinct photos of the actual pair. You can assign a captured or library photo below. The outer side always becomes the cover.</p>
      {listingPhotoSlots.map(({id,label,hint})=>{
        const assigned=activeSlots[id];
        const chosen=typeof assigned==='string'?'library:'+assigned:assigned?'upload:'+files.indexOf(assigned):'';
        const preview=typeof assigned==='string'?selectedPhotos.find(photo=>photo.path===assigned)?.url:assigned?previews[files.indexOf(assigned)]:undefined;
        return <div key={id} className="min-w-0 space-y-2 rounded-xl border border-zinc-700 p-3">
          <label className="font-semibold" htmlFor={'seller-photo-'+id}>{label}
            <span className="muted text-xs"> {isListingPhotoSlotRequired(id,condition,bGrade?'b-grade':undefined)?'· Required':id==='flaws'?'· Required for pre-owned or B-grade':'· Optional'}</span>
          </label>
          <p className="muted text-xs">{hint}</p>
          {preview&&<Image src={preview} alt={label+' preview'} unoptimized width={96} height={96} className="aspect-square rounded object-cover"/>}
          <input id={'seller-photo-'+id} aria-label={'Upload '+label} className="w-full min-w-0" type="file" accept={photoAccept}
            onChange={e=>{uploadSlot(id,e.currentTarget.files?.[0]);e.currentTarget.value='';}}/>
          {(files.length>0||selectedPhotos.length>0)&&<select aria-label={'Assign an existing photo to '+label} value={chosen} onChange={e=>{
            const value=e.currentTarget.value;
            assignPhoto(id,value.startsWith('upload:')?files[Number(value.slice(7))]:value.startsWith('library:')?value.slice(8):undefined);
            setPhotoNote('');
          }}><option value="">Assign an existing photo</option>
            {files.map((file,index)=><option key={'upload:'+index} value={'upload:'+index} disabled={file.name.startsWith('catalog-reference.')}>Upload {index+1}: {file.name}</option>)}
            {selectedPhotos.map((photo,index)=><option key={photo.path} value={'library:'+photo.path}>Library photo {index+1}</option>)}
          </select>}
        </div>;
      })}
      {photoNote&&<p role="status" className="sm:col-span-2">{photoNote}</p>}
      {renderPhotoPicker()}
      <ListingStep number={2} title="Describe the pair"/>
    </>}
    {detected&&<div className="sm:col-span-2 space-y-1">
      <p role="status" className="rounded-lg border border-emerald-600 bg-emerald-950 p-3 text-emerald-200">{scanNotice}</p>
      <div className="grid grid-cols-2 gap-2">
        <div className="min-w-0 rounded-lg border border-zinc-700 p-2"><p className="text-xs font-semibold">Your Captured Photo</p>{previews[0]?<Image unoptimized src={previews[0]} width={240} height={180} alt="Your sneaker photo" className="aspect-[4/3] w-full object-contain"/>:<p className="muted text-xs">No photo selected</p>}</div>
        <div className="min-w-0 rounded-lg border border-zinc-700 p-2"><p className="text-xs font-semibold">Matched Reference Sneaker</p>{detected.referencePhotoUrl?<Image unoptimized src={detected.referencePhotoUrl} width={240} height={180} alt="Catalog reference photo" className="aspect-[4/3] w-full object-contain"/>:<div className="space-y-1 p-2 text-xs"><p className="muted">Reference photo not yet available</p><strong>{detected.brand} {detected.model}</strong><p>{detected.colorway}</p><p>{detected.styleCode}</p>{detected.retailPrice!=null&&<p>MSRP: ${detected.retailPrice.toFixed(2)}</p>}</div>}</div>
      </div>
      {detected.referencePhotoUrl?.startsWith('/catalog/references/')&&<p className="text-xs"><ReferencePhotoCredit path={detected.referencePhotoUrl}/> · Reference only; upload your own listing photo.</p>}
      {detected.referencePhotoUrl&&!detected.referencePhotoUrl.startsWith('/catalog/references/')&&(condition==='Deadstock'||mode==='live_auction')&&<button type="button" disabled={referenceBusy||referenceAdded||photoCount>=listingPhotoCount.max} onClick={()=>void addReference()}>{referenceAdded?'Reference photo added':referenceBusy?'Adding…':'Use Reference Photo'}</button>}
      {detected.colorway&&<p>Detected colorway: {detected.colorway}</p>}
      {detected.retailPrice!==null&&<p>Detected retail price: {new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(detected.retailPrice)}</p>}
    </div>}
    <label>Brand<select value={brand} onChange={e=>setBrand(e.target.value)} required>
      <option value="">Select brand</option>
      {brands.map(value=><option key={value}>{value}</option>)}
    </select></label>
    {brand==='Other Sneaker'&&<label>Brand name<input name="custom_brand" value={customBrand} onChange={e=>setCustomBrand(e.target.value)} maxLength={64} required pattern={'.*\\S.*'}/></label>}
    <div className="sm:col-span-2 space-y-2">
      {guided&&<button type="button" aria-pressed={youth} className={'min-h-11 !rounded-full '+(youth?'primary':'')}
        disabled={dropship&&mode==='buy_now'} onClick={()=>{setYouth(value=>!value);setSizeSystem('US');}}>{youth?'GS / Kids selected · Switch to adult sizes':'Use GS / Kids sizing'}</button>}
      {guided&&dropship&&mode==='buy_now'&&<p className="muted text-xs">GS / Kids is available for in-hand pairs.</p>}
      {(!guided||!youth)&&<FootwearSizingField required brand={brand==='Other Sneaker'?customBrand:brand}/>}
      <div className="mb-2 flex gap-2" role="group" aria-label="Sizing system">
        {(guided&&youth?(['US'] as const):sizeSystems).map(system=><button type="button" key={system} aria-pressed={sizeSystem===system}
          className={sizeSystem===system?'primary':''} onClick={()=>setSizeSystem(system)}>{system}</button>)}
      </div>
      <label>{guided&&youth?'US youth':sizeSystem} size<select key={sizeSystem+String(youth)} name="size" defaultValue="" required>
        <option value="">Select size</option>
        {sizes.map(size=><option key={size} value={size}>{size}{guided&&youth?'Y':''}</option>)}
      </select></label>
    </div>
    <label>Main Color<select name="color" value={mainColor} onChange={e=>setMainColor(e.target.value)} required>
      <option value="">Select color</option>
      {colors.map(color=><option key={color}>{color}</option>)}
    </select></label>
    <label>Model name (optional)<input name="model_name" value={model} onChange={e=>setModel(e.target.value)} maxLength={100}/></label>
    <label>Style code / SKU (optional)<input name="sku" value={sku} onChange={e=>setSku(e.target.value)} maxLength={64}/></label>
    {guided?<div className="space-y-3 sm:col-span-2">
      <fieldset><legend className="font-semibold">Condition</legend>
        <div className="flex flex-wrap gap-2">
          {([['Deadstock','Brand New / Deadstock'],['b-grade','New – Factory Defect / B-Grade'],['VNDS','Like New / Lightly Worn'],['Pre-Owned','Pre-Owned']] as const).map(([value,label])=>
            <label key={value} className="cursor-pointer"><input type="radio" className="peer sr-only" name="condition_choice" required
              checked={(bGrade?'b-grade':condition)===value} onChange={()=>{setBGrade(value==='b-grade');setCondition(value==='b-grade'?'Deadstock':value);setPhotoNote('');}}/>
              <span className="flex min-h-11 items-center rounded-full border border-zinc-600 px-3 text-sm peer-checked:border-[#006BB6] peer-checked:bg-[#103e64] peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-[#F58426]">{label}</span>
            </label>)}
        </div>
        <input type="hidden" name="condition" value={condition}/>
      </fieldset>
      {condition==='Pre-Owned'&&<fieldset><legend className="font-semibold">Wear level</legend><div className="flex flex-wrap gap-2">
        {wearLevels.map((value,index)=><label key={value} className="cursor-pointer"><input id={'seller-wear-'+index} type="radio" className="peer sr-only" name="wear_level" value={value} required
          checked={wear===value} onChange={()=>setWear(value)}/>
          <span className="flex min-h-11 items-center rounded-full border border-zinc-600 px-3 text-sm peer-checked:border-[#006BB6] peer-checked:bg-[#103e64] peer-focus-visible:ring-2 peer-focus-visible:ring-[#F58426]">{value}</span></label>)}
      </div></fieldset>}
      <fieldset><legend className="font-semibold">Box status</legend><div className="flex flex-wrap gap-2">
        {([['OG All','Original Box'],['no-lid','Missing Lid'],['No Box','No Box'],['Replacement Box','Replacement Box']] as const).map(([value,label])=>
          <label key={value} className="cursor-pointer"><input type="radio" className="peer sr-only" name="box_choice" required
            checked={(noLid&&boxStatus==='OG All'?'no-lid':boxStatus)===value} onChange={()=>{setNoLid(value==='no-lid');setBoxStatus(value==='no-lid'?'OG All':value);}}/>
            <span className="flex min-h-11 items-center rounded-full border border-zinc-600 px-3 text-sm peer-checked:border-[#006BB6] peer-checked:bg-[#103e64] peer-focus-visible:ring-2 peer-focus-visible:ring-[#F58426]">{label}</span></label>)}
        <input name="box" type="hidden" value={boxStatus}/>
      </div></fieldset>
    </div>:<>
    <label>Condition<select name="condition" value={condition} onChange={e=>setCondition(e.target.value)} required><option value="">Select condition</option>{conditions.filter(value=>value!=='Not specified').map(value=><option key={value} value={value}>{conditionLabels[value]}</option>)}</select></label>
    <label>Box status (optional)<select name="box" value={boxStatus} onChange={e=>setBoxStatus(e.target.value)}>{boxes.map(value=><option key={value} value={value}>{boxLabels[value]}</option>)}</select></label>
    </>}
    {guided&&<ListingStep number={3} title="Choose format & price"/>}
    {!studio&&!onMarketplacePosted&&<fieldset className="grid gap-2 sm:col-span-2">
      <legend className="font-bold">List On</legend>
      <div className="grid grid-cols-2 gap-2" role="group" aria-label="List On">
        <button type="button" aria-pressed={destination==='marketplace'} className={'!rounded-full '+(destination==='marketplace'?'primary':'')} onClick={()=>setDestination('marketplace')}>Marketplace</button>
        <button type="button" aria-pressed={destination==='live'} className={'!rounded-full '+(destination==='live'?'primary':'')} onClick={()=>setDestination('live')}>Live Room</button>
      </div>
    </fieldset>}
    {!studio&&(destination==='marketplace'?<>
      <fieldset className="space-y-2 sm:col-span-2">
        <legend className="font-bold">Marketplace format</legend>
        <div className="inline-flex max-w-full flex-wrap gap-1 rounded-3xl border border-[#006BB6]/60 bg-zinc-950 p-1">
          {([['buy_now','Buy Now'],['timed_auction','Open for Bids']] as const).map(([value,label])=>
            <button type="button" key={value} aria-pressed={marketMode===value}
              className={'min-h-11 !rounded-full '+(marketMode===value?'primary':'!border-transparent !bg-transparent hover:!border-[#006BB6]')}
              onClick={()=>{setMarketMode(value);setNote('');}}>{label}</button>)}
        </div>
      </fieldset>
      <div><label>{mode==='buy_now'?(dropship?'Retail selling price':guided?'Asking Price':'Price'):'Starting Bid'} (USD)<input name="price" required type="number" min="5" max="10000" step=".01" value={salePrice} onChange={event=>setSalePrice(event.currentTarget.value)}/></label>{guided&&<ListingPayout price={salePrice} auction={mode==='timed_auction'}/>} {detected?.retailPrice!=null&&<div className="flex flex-wrap items-center gap-2 text-sm"><span>Suggested retail: ${detected.retailPrice.toFixed(2)}</span><button type="button" onClick={()=>{const input=formRef.current?.elements.namedItem('price');if(input instanceof HTMLInputElement)setSalePrice(detected.retailPrice!.toFixed(2));}}>Use Retail Price</button></div>}</div>
      {variantsEnabled&&!studio&&mode==='buy_now'&&!dropship&&!youth&&<ListingVariantRows seller/>}
    </>:<p className="muted sm:col-span-2">Set the starting price and duration in Seller Studio when you start the flash bid.</p>)}
    {mode==='timed_auction'&&<>
      <AuctionTimingFields scheduled={isScheduled} onSchedule={setIsScheduled}/>
      <p className="muted text-sm sm:col-span-2">Payment preview: use Stripe test cards only. No real cards are charged.</p>
    </>}
    {mode==='buy_now'&&<div className="space-y-3 sm:col-span-2">
      <label className="flex items-center gap-2"><input className="!w-auto" type="checkbox" name="dropship" checked={dropship}
        onChange={event=>{setDropship(event.currentTarget.checked);if(event.currentTarget.checked)setYouth(false);}}/> Dropship Item</label>
      {dropship&&<><DropshipFields supplierCost={supplierCost} onCost={setSupplierCost}/>
        <DropshipMargin price={salePrice} cost={supplierCost}/></>}
    </div>}

    {guided&&<ListingStep number={4} title="Set shipping & finish the description"/>}
    {!(dropship&&mode==='buy_now')&&<fieldset id="shipping-presets" className="grid gap-2 scroll-mt-28 sm:col-span-2">
      <legend className="font-bold">Shipping &amp; Returns</legend>
      <div role="group" aria-label="Dispatch time" className="flex flex-wrap gap-2">
        {dispatchPresets.map(item=><button key={item.id} type="button" aria-pressed={shipping.dispatch===item.id}
          className={'min-h-11 '+(shipping.dispatch===item.id?'primary':'')} onClick={()=>{
            shippingChanged.current=true;
            setShipping(current=>({...current,dispatch:item.id}));
            setPresetStatus('');
          }}>{item.label}</button>)}
      </div>
      <label>U.S. delivery estimate<select value={shipping.delivery} onChange={e=>{
        const value=parseShippingPreset(shipping.dispatch,e.currentTarget.value);
        if(value){shippingChanged.current=true;setShipping(value);setPresetStatus('');}
      }}>{deliveryPresets.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <p className="muted text-xs">Only choose a delivery estimate your carrier supports. The listing keeps an estimate separate from dispatch and links to SoldKicks Buyer Protection &amp; Refunds.</p>
      <button type="button" className="w-fit" disabled={savingPreset} onClick={()=>void saveShippingPreset()}>{savingPreset?'Saving…':'Save as my shipping preset'}</button>
      {presetStatus&&<p role="status" className="text-sm">{presetStatus}</p>}
    </fieldset>}
    <fieldset className="grid gap-3 sm:col-span-2">
      <legend className="font-bold">Listing description</legend>
      <p className={'w-fit rounded-full border px-2 py-0.5 text-xs font-bold '+(mode==='buy_now'?'border-[#006BB6]/85 text-sky-200':'border-[#F58426]/70 text-orange-200')} aria-live="polite">
        {mode==='buy_now'?'Buy Now':mode==='live_auction'?'Live Auction':'Timed Auction'}
      </p>
      <label>Official Colorway <span className="muted">(if known)</span><input value={colorway} onChange={e=>setColorway(e.target.value)} maxLength={descriptionLimits.colorway}/></label>
      <label>About This Pair<textarea className="w-full resize-y !min-h-0" value={description} onChange={e=>setDescription(e.target.value)} maxLength={descriptionLimits.about} rows={3}
        placeholder="Write 2–3 short sentences about known materials, colorway, and fit."/></label>
      <button type="button" className="w-fit" disabled={!model.trim()} onClick={()=>{
        const suggested=draftPairDescription({brand:brand==='Other Sneaker'?customBrand:brand,model,colorway,sku});
        if(!description.trim())setDescription(suggested);
        else setScanNotice('Your description was already filled in. Clear it to use a fresh draft.');
      }}>Draft About This Pair</button>
      <div className="flex flex-wrap gap-x-3 gap-y-2">
        {!guided&&<label className="flex items-center gap-2"><input type="checkbox" className="!w-auto"
          checked={boxStatus==='OG All'} onChange={event=>setBoxStatus(event.target.checked?'OG All':'Not specified')}/> Original box</label>}
        {['Extra laces','Hangtags / accessories'].map(item=><label key={item} className="flex items-center gap-2">
          <input type="checkbox" className="!w-auto" checked={extras.includes(item)}
            onChange={event=>setExtras(current=>event.target.checked?[...current,item]:current.filter(entry=>entry!==item))}/> {item}
        </label>)}
      </div>
      <label>Included in Box<textarea className="w-full resize-y !min-h-0" value={included} onChange={e=>setIncluded(e.target.value)} maxLength={descriptionLimits.included} rows={2}
        placeholder="List the actual box, extra laces, hangtags, or accessories. Don't guess."/></label>
      {!guided&&condition==='Deadstock'&&<label className="flex items-center gap-2"><input type="checkbox" className="!w-auto" checked={noLid} onChange={e=>setNoLid(e.target.checked)}/> Box is missing its lid</label>}
      <label>Flaw Notes <span className="muted">{guided?'(required for pre-owned and B-grade pairs)':'(required for pre-owned pairs)'}</span><textarea className="w-full resize-y !min-h-0" value={flaws} onChange={e=>setFlaws(e.target.value)}
        required={condition==='Pre-Owned'||(guided&&bGrade)} maxLength={guided?descriptionLimits.flaws-40:descriptionLimits.flaws} rows={2} placeholder="Describe wear or damage and include clear photos."/></label>
      <p className="muted text-xs">SmartScan can suggest details. Confirm the match and only include information you can verify.</p>
    </fieldset>
    {!guided&&renderPhotoPicker()}
    {guided&&<ListingStep number={5} title="Review & publish"/>}
    {guided&&<p className="muted text-sm sm:col-span-2">Confirm the details above, or open <Link className="underline" href="/seller-tools#listing-check" target="_blank" rel="noreferrer">Listing Check</Link> in another tab without losing your draft.</p>}
    <label className="sm:col-span-2"><input className="!inline-block !w-auto" name="authenticity" type="checkbox" required/> I attest that these sneakers are authentic.</label>
    </fieldset>
    <fieldset disabled={busy} className="mt-4 grid gap-4 sm:grid-cols-2">
    {studio&&<>
      <label>Starting price (USD)<input name="price" required type="number" min="5" max="10000" step=".01"/></label>
      <label>Flash bid duration<select value={duration} onChange={e=>setDuration(e.target.value)}>
        {[15,30,60].map(seconds=><option key={seconds} value={seconds}>{seconds} seconds</option>)}
        <option value="open">Open / No Timer</option>
      </select></label>
      {!studio.canPin&&<p className="sm:col-span-2">Start the broadcast and finish any active flash bid before pinning.</p>}
      {savedId&&<p className="sm:col-span-2">The sneaker is in your live queue. You can retry pinning it here.</p>}
    </>}
    {studio&&!savedId&&<button type="submit" value="save-live-queue" className="sm:col-span-2" disabled={busy}>Save to Live Queue</button>}
    <button type="submit" disabled={studio&&!studio.canPin} className="primary sm:col-span-2">{busy?'Saving…':studio?'Pin & Start Flash Bid':mode==='live_auction'?'Queue sneakers':mode==='timed_auction'&&isScheduled?'Schedule listing':'Publish listing'}</button>
    <p role="status" className="wrap-break-word sm:col-span-2">{note}</p>
  </fieldset></form>}
  </div>;
}
