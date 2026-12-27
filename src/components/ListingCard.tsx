'use client';
import OrdinaryBetaShippingForm from './OrdinaryBetaShippingForm';
import AddToShoppingBag from '@/components/AddToShoppingBag';
import {useContext,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import LocalizedListingSize from './LocalizedListingSize';
import ListingSizePicker from './ListingSizePicker';
import ShoeSizeGuide from './ShoeSizeGuide';
import Image from 'next/image';
import ListingPhotoGallery from './ListingPhotoGallery';
import SneakerListingDetails from './SneakerListingDetails';
import {useSavedItems} from '@/app/profile/saved-store';
import AdminRemoveListing from './AdminListingModeration';
import {CheckoutAvailability} from '@/components/CheckoutAvailability';
import {useRouter} from 'next/navigation';
import LiveAuctionPayment,{LiveBidSetup} from '@/components/LiveAuctionPayment';
import {liveBidFreeNotice,liveBidSetupRequired} from '@/lib/live-auction-payment-policy';
import {storefrontPreviewNotice,storefrontTestCardRequired} from '@/lib/storefront-bid-window';
import {stripeHostedTestCheckoutUrl} from '@/lib/storefront-preview-policy';
import {boxLabels,conditionLabels,dollars,listingSize,send,type Listing} from '@/lib/market';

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
  const availability=useContext(CheckoutAvailability);
  const storefrontBid=item.listing_type==='timed_auction'&&item.storefront_duration_seconds!=null;
  const testSettlement=storefrontBid&&availability.storefrontSettlement;
  const [consent,setConsent]=useState(false);
  const grouped=item.listing_type==='buy_now'&&Boolean(item.listing_group_id);
  const picker=grouped&&availability.variants&&!roomId;
  const checkoutEnabled=item.ordinary_buy_now?availability.ordinary&&!roomId:!grouped&&!storefrontBid&&(item.is_official?availability.official:availability.independent);
  const {saved,toggle}=useSavedItems(saveHref?userId:null);
  const isSaved=saved.some(entry=>entry.id===item.id);
  const [note,setNote]=useState('');
  const [busy,setBusy]=useState(false);
  // One request UUID per bid tap: a retry of the same tap (lost response)
  // reuses it so the server returns the original bid; a new amount, round,
  // or listing is a new intent and gets a fresh UUID.
  const bidRequest=useRef<{id:string;listingId:string;amountCents:number;roundStartedAt:string|null|undefined}|null>(null);
  const [showSetup,setShowSetup]=useState(false);
  const [showShipTo,setShowShipTo]=useState(false);
  const seconds=item.ends_at && now!==null?Math.max(0,Math.ceil((Date.parse(item.ends_at)-now)/1000)):null;
  const active=item.status==='active';
  const winner=seconds===0 && userId!==null && userId===item.high_bidder_id;
  const live=item.listing_type==='live_auction';
  const openFlash=active&&live&&liveOffer&&item.ends_at===null;
  const canBuy=!grouped&&!storefrontBid&&active&&(item.listing_type==='buy_now'||winner&&!item.live_auto_payment||
    (item.listing_type==='timed_auction'&&seconds!==null&&seconds>0&&!!item.buy_now_cents&&!item.high_bid_cents));
  const canBid=active&&item.listing_type!=='buy_now'&&(!live||liveOffer)&&(openFlash||(seconds!==null&&seconds>0));
  const nextBidCents=item.high_bid_cents===null?item.price_cents:item.high_bid_cents+500;
  async function act(path:'bids'|'checkout'){
    if(!userId){router.push('/login');return;}
    if(path==='checkout'&&item.ordinary_buy_now){setShowShipTo(true);return;}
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
      let requestId:string|undefined;
      if(path==='bids'&&item.live_auto_payment){
        const prior=bidRequest.current;
        if(!prior||prior.listingId!==item.id||prior.amountCents!==nextBidCents||
          prior.roundStartedAt!==item.live_round_started_at)
          bidRequest.current={id:crypto.randomUUID(),listingId:item.id,amountCents:nextBidCents,roundStartedAt:item.live_round_started_at};
        requestId=bidRequest.current!.id;
      }
      const data=await send(path,{listingId:item.id,roomId,...(path==='bids'&&item.live_auto_payment?
        {amountCents:nextBidCents,roundStartedAt:item.live_round_started_at,requestId}:path==='bids'&&storefrontBid?{amountCents:nextBidCents,...(storefrontCheckout?{setupSessionId,consent:true}:{})}:{})});
      if(path==='bids')bidRequest.current=null;
      if(path==='checkout') window.location.assign(data.url);
      else {setNote(storefrontBid?'Preview bid placed. No real payment was collected.':'Bid placed.');if(storefrontBid)router.refresh();}
    } catch(error){const message=(error as Error).message;setNote(message);
      if(message===liveBidSetupRequired)setShowSetup(true);
      if(storefrontBid&&message!==storefrontTestCardRequired)router.refresh();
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
    {compact&&item.photo_urls[0]&&<Image unoptimized width={80} height={80} src={item.photo_urls[0]} alt={[item.brand,item.model_name,item.main_color,listingSize(item)].filter(Boolean).join(' · ')} className="mb-2 size-20 rounded-lg object-cover"/>}
    {!compact&&<ListingPhotoGallery key={item.id} photos={item.photo_urls} title={item.brand+' '+item.model_name}/>}
    <div className={compact?'space-y-2':'space-y-2 p-5'}>
      <p className="text-xs font-bold uppercase tracking-widest text-emerald-400">{item.brand} · {item.product_category==='streetwear'?'Streetwear':'Sneakers'}</p>
      <p className={'inline-flex w-fit rounded-full border px-2 py-0.5 text-xs font-bold '+(live||item.listing_type==='timed_auction'?'border-[#F58426]/70 text-orange-200':'border-[#006BB6]/85 text-sky-200')}>
        {live?'Live Auction':item.listing_type==='timed_auction'?'Timed Auction':'Buy Now'}
      </p>
      <h3 className="text-xl font-black">{item.model_name}</h3>
      {(compact||item.product_category==='streetwear')&&<p className="muted text-sm">{!picker&&<><LocalizedListingSize item={item}/> · </>}{[item.main_color,item.style_code_sku,conditionLabels[item.condition],item.product_category!=='streetwear'?boxLabels[item.box_status]:null].filter(Boolean).join(' · ')}</p>}
      {!compact&&item.product_category!=='streetwear'&&<ShoeSizeGuide brand={item.brand}/>}
      {!compact&&item.product_category==='streetwear'&&item.description&&<p className="wrap-break-word whitespace-pre-wrap">{item.description}</p>}
      <p className="muted text-sm">Sold by {item.is_official?<Link className="underline" href="/marketplace?shop=official">SoldKicks Official</Link>:item.seller?<Link className="underline" href={'/sellers/'+item.seller_id}>@{item.seller.username}</Link>:'seller'}</p>
      {picker?<ListingSizePicker key={item.id} item={item} userId={userId} testCheckout={availability.variantTestCheckout}/>:
        <p className="font-bold tabular-nums">{dollars(item.high_bid_cents??item.price_cents)} {item.leader&&<small className="muted"> · @{item.leader.username}</small>}</p>}
      {(compact||item.product_category==='streetwear')&&item.is_dropship&&item.shipping_min_days!=null&&item.shipping_max_days!=null&&
        <p className="muted text-sm">Ships from a supplier · Estimated to ship in {item.shipping_min_days===item.shipping_max_days?item.shipping_min_days:`${item.shipping_min_days}–${item.shipping_max_days}`} days</p>}
      {item.retail_price_cents!=null&&<p className="muted text-xs">Suggested retail: {dollars(item.retail_price_cents)}</p>}
      {openFlash&&!hideLiveCountdown&&<p className="text-sm text-emerald-400">Open · No Timer</p>}
      {seconds!==null&&(!hideLiveCountdown||!live||seconds===0)&&<p className="text-sm text-emerald-400 tabular-nums">{seconds===0?(live&&item.high_bidder_id?'Winner awarded':'Auction closed'):seconds>=3600?Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m':Math.floor(seconds/60)+'m '+seconds%60+'s'}</p>}
      {item.status==='sold'&&<p>Sold</p>}
      {storefrontBid&&<p className="muted text-xs" id={'storefront-preview-'+item.id}>{testSettlement?'Stripe Sandbox only. No real funds hold or charge. If you win, SoldKicks attempts one test payment for the winning amount.':storefrontPreviewNotice}</p>}
      {live&&item.live_auto_payment&&winner&&<LiveAuctionPayment listingId={item.id}/>}
      {canBid&&userId&&item.live_auto_payment&&!showSetup&&
        <button type="button" className="underline text-sm" onClick={()=>setShowSetup(true)}>Set up card &amp; shipping</button>}
      {showSetup&&canBid&&userId&&item.live_auto_payment&&<LiveBidSetup roomId={roomId} onCancel={()=>setShowSetup(false)}/>}
      <div className="flex flex-wrap gap-2">
        {userId&&userId!==item.seller_id&&saveHref&&<button type="button" aria-pressed={isSaved}
          onClick={()=>{
            if(!toggle({id:item.id,href:saveHref,title:item.brand+' '+item.model_name,priceCents:item.price_cents,photoUrl:item.photo_urls[0]}))
              setNote('This browser could not update Saved Items.');
          }}>
          {isSaved?'Saved':'Save'}
        </button>}
        {canBid&&<div className="flex min-w-0 flex-col items-start gap-1">
          {testSettlement&&userId&&userId!==item.seller_id&&userId!==item.high_bidder_id&&<label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="!w-auto" checked={consent} onChange={event=>setConsent(event.target.checked)}/>
            <span>I agree to save a Stripe test card and pay {dollars(nextBidCents)} in Sandbox if this bid wins. Complete test setup, then return here to confirm your bid.</span>
          </label>}
          <button disabled={busy||userId===item.seller_id||userId!==null&&(userId===item.high_bidder_id||testSettlement&&!consent)} className="primary" aria-describedby={item.live_auto_payment?'live-free-bid-'+item.id:storefrontBid?'storefront-preview-'+item.id:undefined} onClick={()=>act('bids')}>{busy&&item.live_auto_payment?'Placing bid…':busy&&storefrontBid?'Checking card…':storefrontBid?'Preview bid · '+dollars(nextBidCents):item.live_auto_payment?'Bid '+dollars(nextBidCents):item.high_bid_cents?'Bid +$5':'Place bid · '+dollars(item.price_cents)}</button>
          {item.live_auto_payment&&<p id={'live-free-bid-'+item.id} className="muted text-xs">{liveBidFreeNotice}</p>}
        </div>}
        {item.listing_type==='buy_now'&&!item.ordinary_buy_now&&!grouped&&canBuy&&userId!==item.seller_id&&<AddToShoppingBag listingId={item.id}/>}
        {canBuy&&!checkoutEnabled&&<span className="muted text-sm">Preview · checkout not available</span>}
        {canBuy&&checkoutEnabled&&item.ordinary_buy_now&&userId&&userId!==item.seller_id&&showShipTo&&
          <OrdinaryBetaShippingForm key={item.id} listingId={item.id} onCancel={()=>setShowShipTo(false)}/>}
        {canBuy&&checkoutEnabled&&userId!==item.seller_id&&(!item.ordinary_buy_now||!showShipTo)&&<button disabled={busy} className="primary" onClick={()=>act('checkout')}>{winner?'Pay winning bid':item.listing_type==='buy_now'?'Buy Now':'Buy Now · '+dollars(item.buy_now_cents!)}</button>}
        {note&&<p role="status" className="w-full text-sm">{note} {(note==='Save a card in your profile before bidding live'||note==='Add a verified card to check out'||note===storefrontTestCardRequired)&&<button className="underline" disabled={busy} onClick={()=>void saveBidCard()}>{storefrontBid?'Set up a Stripe test card':'Add card securely'}</button>}</p>}
      </div>
      {!compact&&item.product_category!=='streetwear'&&<SneakerListingDetails item={item} chooseSize={picker} checkoutEnabled={checkoutEnabled}/>}
      <AdminRemoveListing listingId={item.id} compact={compact} showEnd={active&&(live?liveOffer:item.listing_type==='timed_auction')&&(seconds===null||seconds>0)}/>
    </div>
  </article>;
}
