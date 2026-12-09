import Link from 'next/link';
import {notFound} from 'next/navigation';
import {parseOpenAuctionObservationLocator} from '@/lib/soldkicks-open-auction-observation.mjs';
import {openAuctionObservationRuntime} from '@/lib/soldkicks-open-auction-observation-runtime';
import Observation from './view';
import {readOpenAuctionPreparationScope} from '@/lib/soldkicks-open-auction-preparation.mjs';

export const dynamic='force-dynamic';
export const metadata={title:'Auction draft · Seller Studio',robots:{index:false,follow:false}};

export default async function OpenAuctionObservationPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  const raw=await searchParams;
  const query=new URLSearchParams();
  for(const [key,value] of Object.entries(raw)){
    if(typeof value!=='string')notFound();
    query.append(key,value);
  }
  const locator=parseOpenAuctionObservationLocator(query);
  if(!locator)notFound();
  const row=await openAuctionObservationRuntime().observe(locator);
  if(!row)notFound();
  return <section className="mx-auto max-w-3xl space-y-4">
    <Link className="button" href="/sell/studio">← Back to Seller Studio</Link>
    <Observation initial={row} canRetire={Boolean(readOpenAuctionPreparationScope())}/>
  </section>;
}
