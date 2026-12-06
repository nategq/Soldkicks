'use client';
import {useEffect} from 'react';
import {getBag,saveBag} from '@/app/cart/bag-store';
import {bagPendingKey,consumePaidBagOrder} from '@/lib/shopping-bag';
export default function OrderBagCleanup({orderId,listingId}:{orderId:string;listingId:string}){
  useEffect(()=>{
    try{
      const next=consumePaidBagOrder(getBag(),window.localStorage.getItem(bagPendingKey),orderId,listingId);
      if(next&&saveBag(next))window.localStorage.removeItem(bagPendingKey);
    }catch{/* Confirmation and shopping bag navigation still work if local storage is disabled. */}
  },[orderId,listingId]);
  return null;
}
