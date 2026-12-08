import {admin,viewer} from '@/lib/server';
import {handlePreviewAuctionChat} from '@/lib/soldkicks-direct-auction-preview-chat.mjs';
import {readAuctionPreviewScope} from '@/lib/soldkicks-direct-auction-preview-scope.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

function chat(request:Request){
  return handlePreviewAuctionChat(request,{
    scope:readAuctionPreviewScope(process.env),
    async viewVerifiedSession(){
      const user=await viewer();
      return user&&!user.is_anonymous?{id:user.id,emailVerified:Boolean(user.email_confirmed_at)}:null;
    },
    async rpc(name:string,args:Record<string,unknown>){
      if(!['soldkicks_auction_preview_assert_scope','soldkicks_auction_preview_chat_list',
        'soldkicks_auction_preview_chat_post'].includes(name))throw Error('Unexpected chat operation');
      const {data,error}=await admin().rpc(name,args);
      if(error)throw Error('Fixture chat unavailable');
      return data;
    },
  });
}
export const GET=chat;
export const POST=chat;
