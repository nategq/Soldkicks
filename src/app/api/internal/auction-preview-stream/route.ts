import {StreamClient} from '@stream-io/node-sdk';
import {admin,viewer} from '@/lib/server';
import {handleAuctionPreviewStream} from '@/lib/soldkicks-direct-auction-preview-stream.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function POST(request:Request){
  return handleAuctionPreviewStream(request,{
    env:process.env,
    makeStream:(publicKey:string,secret:string)=>new StreamClient(publicKey,secret),
    async loadVerifiedViewer(){
      const user=await viewer();
      return user&&!user.is_anonymous?{id:user.id,emailVerified:Boolean(user.email_confirmed_at)}:null;
    },
    async rpc(name:string,args:Record<string,unknown>){
      const {data,error}=await admin().rpc(name,args);
      if(error)throw Error('Preview auction database unavailable');
      return data;
    },
  });
}
