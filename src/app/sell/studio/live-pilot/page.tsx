import {notFound} from 'next/navigation';
import {viewer} from '@/lib/server';
import {readLiveAuctionBrowserScope} from '@/lib/soldkicks-live-direct-auction-browser-scope.mjs';
import {readHostedLivePilotHostWorkspace} from '@/lib/soldkicks-live-direct-auction-browser-runtime';
import PilotStudio from './studio';

export const dynamic='force-dynamic';
export default async function LivePilotStudio(){
  const scope=readLiveAuctionBrowserScope();
  if(!scope)notFound();
  const user=await viewer();
  if(user?.id!==scope.hostId||!user.email_confirmed_at||user.is_anonymous)notFound();
  const workspace=await readHostedLivePilotHostWorkspace(user);
  if(!workspace)notFound();
  return <PilotStudio initialRoom={workspace.room} lots={workspace.lots}/>;
}
