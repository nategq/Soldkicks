'use client';
import {useContext,useEffect,useState} from 'react';
import Link from 'next/link';
import LocalizedFootwear,{useFootwearLocales} from './LocalizedFootwear';
import {localizedFootwear} from '@/lib/localized-footwear';
import Image from 'next/image';
import {useSavedItems} from '@/app/profile/saved-store';
import AdminRemoveListing from './AdminListingModeration';
import {CheckoutAvailability} from '@/components/CheckoutAvailability';
import {useRouter} from 'next/navigation';
import LiveAuctionPayment,{LiveBidSetup} from '@/components/LiveAuctionPayment';
import {liveBidHoldNotice,liveBidSetupRequired} from '@/lib/live-auction-payment-policy';
import {storefrontPreviewNotice,storefrontTestCardRequired} from '@/lib/storefront-bid-window';
import {stripeHostedTestCheckoutUrl} from '@/lib/storefront-preview-policy';
import {availableQuantity,buyableVariants,maximumVariantQuantity,selectedVariant,type BuyableVariant} from '@/lib/buyer-listing-variants';
import {boxLabels,conditionLabels,dollars,send,type Listing} from '@/lib/market';

export function useClock(){
  const [now,setNow]=useState<number|null>(null);
  useEffect(()=>{
    const tick=()=>setNow(Date.now());
    tick();
    const timer=setInterval(tick,1000);
    return ()=>clearInterval(timer);
  },[]);
  return now;
}

export default function ListingCard({item,userId,now,compact=false,roomId,liveOffer=false,hideLiveCountdown=false,saveHref}:{item:Listing;userId:string|null;now:number|null;compact?:boolean;roomId?:string;liveOffer?:boolean;hideLiveCountdown?:boolean;saveHref?:string}){
  const router=useRouter();
  const locales=useFootwearLocales();
  const availability=useContext(CheckoutAvailability);
  const storefrontBid=item.listing_type==='timed_auction'&&item.storefront_duration_seconds!=null;
  const testSettlement=storefrontBid&&availability.storefrontSettlement;
  const [consent,setConsent]=useState(false);
  const groupId=item.listing_type==='buy_now'?item.listing_group_id??null:null;
  const checkoutEnabled=!storefrontBid&&(item.is_official?availability.official:!groupId&&availability.independent);
  const {saved,toggle}=useSavedItems(saveHref?userId:null);
  const isSaved=saved.some(entry=>entry.id===item.id);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  const [showSetup,setShowSetup]=useState(false);
  const [stockRevision,setStockRevision]=useState(0);
  const [variantStock,setVariantStock]=useState<{listingId:string;groupId:string;options:BuyableVariant[];error:boolean}|null>(null);
  const [variantSelection,setVariantSelection]=useState<{listingId:string;variantId:string;quantity:number}|null>(null);
  useEffect(()=>{
    if(!groupId)return;
    const controller=new AbortController();
    const listingId=item.id;
    let reading=false;
    const update=()=>{
      if(reading||document.visibilityState!=='visible')return;
      reading=true;
      void fetch('/api/listings/variants?listing='+encodeURIComponent(listingId),{signal:controller.signal,cache:'no-store'})
        .then(async response=>{
          if(!response.ok)throw new Error('Size availability is unavailable.');
          const body:unknown=await response.json();
          if(!body||typeof body!=='object'||!('options' in body)||!Array.isArray(body.options))throw new Error('Invalid size data.');
          if(!controller.signal.aborted)setVariantStock({listingId,groupId,options:buyableVariants(body.options,groupId),error:false});
        }).catch(()=>{
          if(!controller.signal.aborted)setVariantStock({listingId,groupId,options:[],error:true});
        }).finally(()=>{reading=false;});
    };
    update();
    const timer=window.setInterval(update,30_000);
    document.addEventListener('visibilitychange',update);
    return ()=>{
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',update);
    };
  },[groupId,item.id,stockRevision]);
  const stock=groupId&&variantStock?.listingId===item.id&&variantStock.groupId===groupId?variantStock:null;
  const selection=variantSelection?.listingId===item.id?variantSelection:null;
  const variant=selectedVariant(stock?.options??[],selection?.variantId??null,item.id);
  const quantity=availableQuantity(selection?.variantId===variant?.listing_id?selection?.quantity??1:1,variant);

  const seconds=item.ends_at && now!==null?Math.max(0,Math.ceil((Date.parse(item.ends_at)-now)/1000)):null;
  const active=item.status==='active';
  const winner=seconds===0 && userId!==null && userId===item.high_bidder_id;
  const live=item.listing_type==='live_auction';
  const openFlash=active&&live&&liveOffer&&item.ends_at===null;
  const canBuy=!storefrontBid&&(groupId?Boolean(variant):active&&(item.listing_type==='buy_now'||winner&&!item.live_auto_payment||
    (item.listing_type==='timed_auction'&&seconds!==null&&seconds>0&&!!item.buy_now_cents&&!item.high_bid_cents)));
  const canBid=active&&item.listing_type!=='buy_now'&&(!live||liveOffer)&&(openFlash||(seconds!==null&&seconds>0));
  const nextBidCents=item.high_bid_cents===null?item.price_cents:item.high_bid_cents+500;
  async function act(path:'bids'|'checkout'){
    if(!userId){router.push('/login');return;}
    setBusy(true);
    setNote('');
    let setupSessionId:string|undefined;
    const storefrontCheckout=path==='bids'&&testSettlement;
    try {
      if(storefrontCheckout){
        if(!consent){setNote('Confirm the Stripe Sandbox terms before bidding.');return;}
        const url=new URL(window.location.href);
        setupSessionId=url.searchParams.get('storefront_setup')??undefined;
        if(!setupSessionId){
          const setup=await send('storefront-settlement',{action:'start_setup',listingId:item.id,amountCents:nextBidCents,consent:true});
          const redirect=stripeHostedTestCheckoutUrl(setup.url);
          if(!redirect)throw new Error('Stripe test card setup is unavailable.');
          window.location.assign(redirect);
          return;
        }
      }
      if(path==='checkout'&&groupId&&(!variant||!item.is_official)){setNote('This size is not available for checkout.');return;}
      const data=await send(path,{listingId:path==='checkout'&&variant?variant.listing_id:item.id,roomId,
        ...(path==='checkout'&&groupId&&item.is_official?{quantity}:{}),...(path==='bids'&&item.live_auto_payment?
        {amountCents:nextBidCents,roundStartedAt:item.live_round_started_at}:path==='bids'&&storefrontBid?{amountCents:nextBidCents,...(storefrontCheckout?{setupSessionId,consent:true}:{})}:{})});
      if(path==='checkout') window.location.assign(data.url);
      else {setNote(storefrontBid?'Preview bid placed. No real payment was collected.':'Bid placed.');if(storefrontBid)router.refresh();}
    } catch(error){const message=(error as Error).message;setNote(message);
      if(message===liveBidSetupRequired)setShowSetup(true);
      if(storefrontBid&&message!==storefrontTestCardRequired)router.refresh();
      if(path==='checkout'&&groupId)setStockRevision(revision=>revision+1);
    }
    finally {
      if(setupSessionId){const url=new URL(window.location.href);url.searchParams.delete('storefront_setup');window.history.replaceState(window.history.state,'',url);}
      setBusy(false);
    }
  }
  async function saveBidCard(){
    setBusy(true);
    try{
      const data=await send('stripe/onboard',storefrontBid?{action:'storefront_card',listingId:item.id}:{action:'card',returnRoomId:roomId});
      window.location.assign(data.url);
    }catch(error){setNote((error as Error).message);setBusy(false);}
  }
  return <article className={compact?'rounded-xl bg-zinc-950/85 p-4 backdrop-blur-md':'panel p-0 overflow-hidden'}>
    {compact&&item.photo_urls[0]&&<Image unoptimized width={80} height={80} src={item.photo_urls[0]} alt={item.brand+' '+item.model_name} className="mb-2 size-20 rounded-lg object-cover"/>}
    {!compact&&<div className="grid grid-cols-4 gap-px bg-zinc-800">
      {item.photo_urls.map((url,index)=><a key={url} href={url} target="_blank" rel="noreferrer" className={index===0?'col-span-4':''}>
        <Image unoptimized width={index===0?640:160} height={index===0?480:160} src={url} alt={item.model_name+' photo '+(index+1)} className={index===0?'aspect-[4/3] w-full object-cover':'aspect-square w-full object-cover'} loading="lazy"/>
      </a>)}
    </div>}
    <div className={compact?'space-y-2':'space-y-2 p-5'}>
      <p className="text-xs font-bold uppercase tracking-widest text-emerald-400">{item.brand} · {item.product_category==='streetwear'?'Streetwear · ':''}{live?'Live Flash Bid':storefrontBid?'Open for Bids':item.listing_type.replaceAll('_',' ')}</p>
      <h3 className="text-xl font-black">{item.model_name}</h3>
      {(!groupId||!variant)&&<LocalizedFootwear item={item} showSize={!groupId}/>}
      <p className="muted text-sm">{[item.main_color,item.style_code_sku,conditionLabels[item.condition],item.product_category!=='streetwear'?boxLabels[item.box_status]:null].filter(Boolean).join(' · ')}</p>
      {!compact&&item.description&&<p className="wrap-break-word whitespace-pre-wrap">{item.description}</p>}
      <p className="muted text-sm">Sold by {item.is_official?<Link className="underline" href="/marketplace?shop=official">SoldKicks Official</Link>:item.seller?<Link className="underline" href={'/sellers/'+item.seller_id}>@{item.seller.username}</Link>:'seller'}</p>
      {groupId?<div className="space-y-2">
        {!stock?<p className="muted text-sm" role="status">Checking sizes…</p>:stock.error?
          <p className="muted text-sm" role="status">Size availability could not load. Refresh to try again.</p>:!variant?
          <p className="muted text-sm">No sizes are currently in stock.</p>:<>
          <div className="flex flex-wrap gap-2">
            <label className="min-w-24">Size
              <select value={variant.listing_id} disabled={busy} onChange={event=>setVariantSelection({listingId:item.id,variantId:event.target.value,quantity:1})}>
                {stock.options.map(option=><option key={option.listing_id} value={option.listing_id}>
                  {localizedFootwear({...option,brand:item.brand,footwear_category:option.footwear_category??item.footwear_category},locales).label} · {dollars(option.price_cents)}
                </option>)}
              </select>
            </label>
            <label className="max-w-28">Quantity
              <input type="number" min={1} max={maximumVariantQuantity(variant)} step={1} value={quantity} disabled={busy}
                onChange={event=>setVariantSelection({listingId:item.id,variantId:variant.listing_id,quantity:availableQuantity(event.currentTarget.valueAsNumber,variant)})}/>
            </label>
          </div>
          <LocalizedFootwear item={{...variant,brand:item.brand,footwear_category:variant.footwear_category??item.footwear_category}}/>
          <p className="muted text-sm">{variant.available_units} in stock{maximumVariantQuantity(variant)<variant.available_units?' · '+maximumVariantQuantity(variant)+' per order':''}</p>
          <p className="font-bold tabular-nums" aria-live="polite">{dollars(variant.price_cents*quantity)}{quantity>1&&<small className="muted"> · {dollars(variant.price_cents)} each</small>}</p>
        </>}
      </div>:<p className="font-bold tabular-nums">{dollars(item.high_bid_cents??item.price_cents)} {item.leader&&<small className="muted"> · @{item.leader.username}</small>}</p>}
      {item.is_dropship&&item.shipping_min_days!=null&&item.shipping_max_days!=null&&
        <p className="muted text-sm">Ships from a supplier · Estimated to ship in {item.shipping_min_days===item.shipping_max_days?item.shipping_min_days:`${item.shipping_min_days}–${item.shipping_max_days}`} days</p>}
      {item.retail_price_cents!=null&&<p className="muted text-xs">Suggested retail: {dollars(item.retail_price_cents)}</p>}
      {openFlash&&!hideLiveCountdown&&<p className="text-sm text-emerald-400">Open · No Timer</p>}
      {seconds!==null&&(!hideLiveCountdown||!live||seconds===0)&&<p className="text-sm text-emerald-400 tabular-nums">{seconds===0?(live&&item.high_bidder_id?'Winner awarded':'Auction closed'):seconds>=3600?Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m':Math.floor(seconds/60)+'m '+seconds%60+'s'}</p>}
      {!groupId&&item.status==='sold'&&<p>Sold</p>}
      {storefrontBid&&<p className="muted text-xs" id={'storefront-preview-'+item.id}>{testSettlement?'Stripe Sandbox only. No real funds hold or charge. If you win, SoldKicks attempts one test payment for the winning amount.':storefrontPreviewNotice}</p>}
      {live&&item.live_auto_payment&&winner&&<LiveAuctionPayment listingId={item.id}/>}
      {canBid&&userId&&item.live_auto_payment&&!showSetup&&
        <button type="button" className="underline text-sm" onClick={()=>setShowSetup(true)}>Set up card &amp; shipping</button>}
      {showSetup&&canBid&&userId&&item.live_auto_payment&&<LiveBidSetup roomId={roomId} onCancel={()=>setShowSetup(false)}/>}
      <div className="flex flex-wrap gap-2">
        {userId&&userId!==item.seller_id&&saveHref&&<button type="button" aria-pressed={isSaved}
          onClick={()=>{
            const sizeSource=groupId?variant:item;
            const sizeSnapshot=sizeSource?{
              brand:item.brand,us_size:sizeSource.us_size,size_system:sizeSource.size_system,
              footwear_sizing:sizeSource.footwear_sizing,footwear_category:sizeSource.footwear_category??item.footwear_category,
              product_category:item.product_category,apparel_size:item.apparel_size,
            }:undefined;
            if(!toggle({id:item.id,href:saveHref,title:item.brand+' '+item.model_name,priceCents:variant?.price_cents??item.price_cents,photoUrl:item.photo_urls[0],sizeSnapshot}))
              setNote('This browser could not update Saved Items.');
          }}>
          {isSaved?'Saved':'Save'}
        </button>}
        {canBid&&<div className="flex min-w-0 flex-col items-start gap-1">
          {testSettlement&&userId&&userId!==item.seller_id&&userId!==item.high_bidder_id&&<label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="!w-auto" checked={consent} onChange={event=>setConsent(event.target.checked)}/>
            <span>I agree to save a Stripe test card and pay {dollars(nextBidCents)} in Sandbox if this bid wins. Complete test setup, then return here to confirm your bid.</span>
          </label>}
          <button disabled={busy||userId===item.seller_id||userId!==null&&(userId===item.high_bidder_id||testSettlement&&!consent)} className="primary" aria-describedby={item.live_auto_payment?'live-hold-'+item.id:storefrontBid?'storefront-preview-'+item.id:undefined} onClick={()=>act('bids')}>{busy&&(item.live_auto_payment||storefrontBid)?'Checking card…':storefrontBid?'Preview bid · '+dollars(nextBidCents):item.live_auto_payment?'Bid '+dollars(nextBidCents):item.high_bid_cents?'Bid +$5':'Place bid · '+dollars(item.price_cents)}</button>
          {item.live_auto_payment&&<p id={'live-hold-'+item.id} className="muted text-xs">{liveBidHoldNotice}</p>}
        </div>}
        {canBuy&&!checkoutEnabled&&<span className="muted text-sm">Preview · checkout not available</span>}
        {canBuy&&checkoutEnabled&&userId!==item.seller_id&&<button disabled={busy} className="primary" onClick={()=>act('checkout')}>{winner?'Pay winning bid':item.listing_type==='buy_now'?'Buy Now':'Buy Now · '+dollars(item.buy_now_cents!)}</button>}
        {note&&<p role="status" className="w-full text-sm">{note} {(note==='Save a card in your profile before bidding live'||note==='Add a verified card to check out'||note===storefrontTestCardRequired)&&<button className="underline" disabled={busy} onClick={()=>void saveBidCard()}>{storefrontBid?'Set up a Stripe test card':'Add card securely'}</button>}</p>}
      </div>
      <AdminRemoveListing listingId={item.id} compact={compact} showEnd={active&&(live?liveOffer:item.listing_type==='timed_auction')&&(seconds===null||seconds>0)}/>
    </div>
  </article>;
}
