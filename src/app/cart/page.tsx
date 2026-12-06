import type {Metadata} from 'next';
import {configured,viewer} from '@/lib/server';
import ShoppingBag from './shopping-bag';
export const metadata:Metadata={title:'Shopping Bag | SoldKicks',robots:{index:false,follow:false}};
export default async function BagPage({searchParams}:PageProps<'/cart'>){
  const params=await searchParams;
  const user=configured()?await viewer():null;
  return <ShoppingBag userId={user?.id??null} cancelled={params.checkout==='cancelled'}/>;
}
