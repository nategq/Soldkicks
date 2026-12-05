'use client';

import {useActionState,useState} from 'react';
import {categoryText,preferenceCategories,preferredSizes,type FeedPreference,type PreferenceCategory} from '@/lib/buyer-feed';
import {saveBuyerPreference,type BuyerPreferenceResult} from './buyer-personalization';

const initialStatus:BuyerPreferenceResult={kind:'idle'};

export default function BuyerFeedSettings({initial,unavailable}:{initial:FeedPreference;unavailable:boolean}){
  const [category,setCategory]=useState<PreferenceCategory|'all'>(initial.category??'all');
  const [size,setSize]=useState(initial.size===null?'':String(initial.size));
  const [trackStores,setTrackStores]=useState(initial.trackStores);
  const [status,action,busy]=useActionState(saveBuyerPreference,initialStatus);
  return <section className="panel space-y-3 border-[#006BB6]/35" aria-labelledby="buyer-feed-heading">
    <h2 id="buyer-feed-heading">Customize your home feed</h2>
    <p className="muted text-sm">Move matching sneakers higher in your home feed. You’ll still see the rest of the catalog.</p>
    {unavailable?<p role="alert">Feed preferences are temporarily unavailable.</p>:<form action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold">Preferred category
          <select className="min-h-11 w-full" name="category" value={category} disabled={busy} onChange={event=>{
            setCategory(event.target.value as PreferenceCategory|'all');
            setSize('');
          }}>
            <option value="all">All categories</option>
            {preferenceCategories.map(key=><option key={key} value={key}>{categoryText[key]}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-semibold">Preferred size ({category==='kids'?'US GS':category==='women'?'US W':category==='men'?'US M':'US'})
          {category==='all'&&<input type="hidden" name="size" value=""/>}
          <select className="min-h-11 w-full" name={category==='all'?undefined:'size'} disabled={busy||category==='all'}
            value={size} onChange={event=>setSize(event.target.value)}>
            <option value="">{category==='all'?'Choose a category first':'All sizes'}</option>
            {category!=='all'&&preferredSizes(category).map(value=><option key={value} value={value}>{value}{category==='kids'?'Y':''}</option>)}
          </select>
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="trackStores" checked={trackStores} disabled={busy} onChange={event=>setTrackStores(event.target.checked)}/>
        Remember shop visits for my private Top 3 list
      </label>
      <p className="muted text-xs">Turn this off to clear your view history. Your favorite sellers won’t change.</p>
      <button type="submit" disabled={busy} className="button min-h-11">Save preferences</button>
      {status.kind!=='idle'&&<p role="status">{status.kind==='saved'?'Preferences saved.':status.kind==='invalid'
        ?'Choose a valid category and size.':'Couldn’t save preferences right now. Try again.'}</p>}
    </form>}
  </section>;
}
