'use client';

import {useEffect,useState} from 'react';
import {multiSellerLiveRoomEndpoint,readMultiSellerLivePanel} from '@/lib/soldkicks-multi-seller-live-panel-contract.mjs';

type Failure='relist_pending'|'relist_ready'|null;

export default function RecentAuctionFailureNotice({roomId}:{roomId:string}){
 const [failure,setFailure]=useState<Failure>(null);
 useEffect(()=>{
   const control=new AbortController();
   let timer:number|undefined;
   let tries=0;
   async function read(){
     let value:Failure=null;
     try{
       const response=await fetch(multiSellerLiveRoomEndpoint+'?'+new URLSearchParams({roomId}),
         {signal:control.signal,cache:'no-store',credentials:'same-origin',redirect:'error'});
       if(response.ok){
         const state=readMultiSellerLivePanel(await response.json(),{roomId,role:'seller'});
         if(state?.sellerPaymentFailure==='relist_pending'||state?.sellerPaymentFailure==='relist_ready')
           value=state.sellerPaymentFailure;
       }
     }catch{/* Unknown state is never a failure or permission to relist. */}
     if(control.signal.aborted)return;
     setFailure(value);
     if(value!=='relist_ready'&&++tries<12)timer=window.setTimeout(()=>void read(),5000);
   }
   void read();
   return ()=>{control.abort();window.clearTimeout(timer);};
 },[roomId]);
 if(!failure)return null;
 return <p role="alert" className="panel text-sm text-orange-200">{failure==='relist_ready'
   ? 'The winner’s payment did not go through in your last broadcast. The item is back in your queue and can be auctioned again.'
   : 'The winner’s payment did not go through in your last broadcast. Wait for the item to return to your queue before auctioning it again.'}</p>;
}
