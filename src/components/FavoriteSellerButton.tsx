'use client';

import {useActionState} from 'react';
import {setFavoriteSeller} from '@/app/profile/buyer-personalization';

export default function FavoriteSellerButton({sellerId,initial,storeName}:{sellerId:string;initial:boolean;storeName:string}){
  const [status,action,busy]=useActionState(setFavoriteSeller.bind(null,sellerId),{favorite:initial});
  return <form action={action} className="min-w-0">
    <input type="hidden" name="favorite" value={status.favorite?'0':'1'}/>
    <button type="submit" className="button min-h-11" disabled={busy} aria-pressed={status.favorite}
      aria-label={(status.favorite?'Remove favorite: ':'Favorite shop: ')+storeName}>
      <span aria-hidden="true">{status.favorite?'♥':'♡'}</span>{' '}{status.favorite?'Saved':'Save shop'}
    </button>
    {status.error&&<p role="alert" className="mt-1 text-sm">Couldn’t update this favorite. Try again.</p>}
  </form>;
}
