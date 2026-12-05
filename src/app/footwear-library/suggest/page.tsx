import type {Metadata} from 'next';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import {footwearLibrarySuggestionsEnabled,footwearLibraryPath} from '@/lib/footwear-library-rollout';
import SuggestFootwear from './suggest-form';

export const metadata:Metadata={title:'Suggest Footwear | SoldKicks',robots:{index:false,follow:false}};

export default function FootwearSuggestionPage(){
 if(!footwearLibrarySuggestionsEnabled())notFound();
 return <main className="mx-auto max-w-xl space-y-4">
   <Link href={footwearLibraryPath} className="inline-flex min-h-11 items-center underline">← Back to Footwear Library</Link>
   <h1>Suggest a pair</h1>
   <p>Can’t find the footwear? Send the identity for review. This does not list it for sale or add stock.</p>
   <SuggestFootwear/>
 </main>;
}
