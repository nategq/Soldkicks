'use client';
import Link from 'next/link';
import {useState} from 'react';
import {getBag,saveBag} from '@/app/cart/bag-store';
import {addBagEntry} from '@/lib/shopping-bag';

export default function AddToShoppingBag({listingId,quantity=1,available=1}:{listingId:string;quantity?:number;available?:number}){
  const [status,setStatus]=useState<'added'|'limit'|'blocked'>();
  return <div className="flex flex-wrap items-center gap-2">
    <button className="min-h-11" type="button" onClick={()=>{
      const next=addBagEntry(getBag(),listingId,quantity,available);
      setStatus(!next?'limit':saveBag(next)?'added':'blocked');
    }}>Add to Bag</button>
    {status&&<p role="status" className="muted text-sm">{status==='added'?'Added to your bag.':status==='limit'?'Your bag already has the available quantity or is full.':'This browser could not save your bag.'} <Link className="underline" href="/cart">View Shopping Bag</Link></p>}
  </div>;
}
