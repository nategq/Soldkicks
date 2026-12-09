import {processScheduledShowAlerts} from '@/lib/scheduled-live-show-worker';
import {admin} from '@/lib/server';
import {notifyMarketplace} from '@/lib/marketplace-notifications';

type Job={id:string;kind:'auction-win'|'auction-outbid'|'listing-live'|'order-buyer-reply'|'order-seller-reply';user_id:string;entity_id:string;room_id:string|null};

export async function processMarketplaceEvents(){
  const shows=processScheduledShowAlerts().catch(()=>undefined);
  const client=admin();
  const {data,error}=await client.rpc('soldkicks_claim_marketplace_events').abortSignal(AbortSignal.timeout(3500));
  if(error){console.warn('Could not claim marketplace email events');await shows;return;}
  await Promise.allSettled(((data??[]) as Job[]).map(async job=>{
    let copy:{subject:string;title:string;message:string;href:string;cta:string};
    switch(job.kind){
      case 'auction-win':
        copy={subject:'👟 You won a SoldKicks auction',title:'Your bid won!',message:'Open your dashboard to see your winning bid and check out securely on SoldKicks.',href:'/profile?view=purchases',cta:'View my winning bid'};
        break;
      case 'auction-outbid':
        copy={subject:'Someone passed your live bid',title:'You were outbid',message:'Another buyer placed a higher bid. Check the live auction for its current status.',href:job.room_id?'/live/'+job.room_id:'/live-rooms',cta:'View live auctions'};
        break;
      case 'listing-live':
        copy={subject:'🔥 Your SoldKicks listing went live',title:'Your listing is live',message:'Your sneaker listing is visible to buyers. Manage it from your Seller Dashboard.',href:'/sell?view=listings',cta:'View my listings'};
        break;
      case 'order-buyer-reply':
      case 'order-seller-reply': {
        const sender=job.kind==='order-buyer-reply'?'buyer':'seller';
        copy={subject:'New message about a SoldKicks order',title:'A new order message',message:'Your '+sender+' sent you a message. Sign in to read it and reply securely on SoldKicks.',href:'/orders/'+job.entity_id,cta:'Open order conversation'};
        break;
      }
      default:return;
    }
    const result=await notifyMarketplace({userId:job.user_id,kind:job.kind,eventId:job.id,...copy});
    if(result==='retry')return;
    const finish=await client.rpc('soldkicks_finish_marketplace_event',{p_id:job.id}).abortSignal(AbortSignal.timeout(3000));
    if(finish.error)console.warn('Could not record marketplace email completion');
  }));
  await shows;
}
