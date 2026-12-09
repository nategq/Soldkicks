import {notFound} from 'next/navigation';
import {hostedMultiSellerSandboxBrowser} from '@/lib/soldkicks-multi-seller-auction-sandbox-browser-runtime';
import BrowserRoom from './room';
export const dynamic='force-dynamic';
export const metadata={title:'Private auction rehearsal',robots:{index:false,follow:false}};
export default async function SandboxRoom({params}:{params:Promise<{roomId:string}>}){
 const {roomId}=await params,initial=await hostedMultiSellerSandboxBrowser().view(roomId);
 if(!initial)notFound();
 return <BrowserRoom initial={initial}/>;
}
