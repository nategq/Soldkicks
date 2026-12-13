import type {SavedListing} from './saved-store';

export type SavedOrder = 'recent' | 'price-low' | 'price-high';

export function savedListingView(saved:readonly SavedListing[],query:string,order:SavedOrder) {
  const terms=query.slice(0,100).toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches=saved.filter(item=>terms.every(term=>item.title.toLowerCase().includes(term)));
  if(order==='price-low')matches.sort((a,b)=>a.priceCents-b.priceCents);
  if(order==='price-high')matches.sort((a,b)=>b.priceCents-a.priceCents);
  return matches;
}
