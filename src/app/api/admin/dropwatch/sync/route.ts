import {NextResponse} from 'next/server';
import {requireAdministrator} from '@/lib/administrator';
import {admin,validRequestOrigin} from '@/lib/server';
import {syncStockX} from '@/lib/dropwatch-stockx-sync';
import {discoverDropwatchPhotos} from '@/lib/dropwatch-photo-sync';
export const maxDuration=60;

export async function POST(request:Request){
  if(!validRequestOrigin(request))return new Response('Forbidden',{status:403});
  await requireAdministrator();
  const size=Number(request.headers.get('content-length'));
  if(!Number.isSafeInteger(size)||size<=0||size>2000)return new Response('Invalid request',{status:400});
  const target=new URL('/admin',request.url);
  const done=(result:string)=>{target.searchParams.set('sync_result',result);return NextResponse.redirect(target,303);};
  try{
    const form=await request.formData();
    const tab=form.get('return_tab')==='approvals'?'approvals':'releases';
    target.searchParams.set('tab',tab);
    if(tab==='approvals')target.hash='dropwatch-photo-approvals';
    const client=admin();
    const [stock,rss]=await Promise.allSettled([syncStockX(client,new Date(),true),discoverDropwatchPhotos(client)]);
    if(stock.status==='rejected'||rss.status==='rejected')return done('error');
    return done(['off','provider-cap-unverified','budget-not-configured'].includes(stock.value.status)?'off':stock.value.status==='no-eligible-target-or-budget'?'no-target':'updated');
  }catch{return done('error');}
}
