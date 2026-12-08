// Offline compiler: emits SQL for review only. It does not connect or install.
import {readFileSync} from 'node:fs';
const file=x=>readFileSync(new URL('../supabase/release-candidates/'+x,import.meta.url),'utf8');
const names=['due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence',
  'pilot-host','buyer-setup','buyer-shipping','terminal-entry','terminal-release','scheduler','actor-projection'];
const tables='marketplace_profiles|soldkicks_live_direct_seller_pilot|live_streams|sneaker_listings|orders|bids|live_bid_holds';
const logic='ensure_marketplace_live_access|marketplace_account_is_banned|marketplace_user_trade_restricted';
const wrap=['pilot_host','get_buyer_setup','reserve_buyer_setup','bind_buyer_setup','mark_buyer_setup_ready'];
const only=new RegExp('public\\.('+tables+'|'+logic+')\\b','g');
function scoped(name){
 let sql=file('soldkicks-live-direct-auction-'+name+'.sql').replace(/^(?:begin|commit);\s*$/gim,'');
 sql=sql.replace(/\bsoldkicks_auction_(?!direct\b)/g,'soldkicks_auction_preview_')
   .replace(only,'soldkicks_auction_preview.$1')
   .replace(/\bsoldkicks_auction_direct\b/g,'soldkicks_auction_preview')
   .replace(/cs_live_/g,'cs_test_');
 for(const method of wrap)sql=sql.replaceAll('public.soldkicks_auction_preview_'+method+'(',
   'soldkicks_auction_preview.kernel_'+method+'(');
 // Isolated fixture has a fixed roster and seller. Never use a production platform ID.
 sql=sql.replaceAll("<>'acct_1UhWcfL3kS8Xmdg8'","='acct_1Ujk8ALgC2nAxcaz'");
 if(name==='due-round') sql=sql.replace('check(livemode)','check(not livemode)');
 if(name==='writer') sql=sql.replace("1000,1000,0,true)","1000,1000,0,false)")
   .replace("1000,1000,0,true,p_checked_at)","1000,1000,0,false,p_checked_at)");
 if(name==='order-handoff')sql=sql.replace("snap.shipping->>'name',true,false,false","snap.shipping->>'name',false,false,false");
 sql=sql.replace(/\bpayment_livemode is (not )?true\b/g,(_m,not)=>'payment_livemode is '+(not??'')+'false');
 if(/\bpublic\.(?!soldkicks_auction_preview_)\w|\bcs_live_|acct_1UhWcfL3kS8Xmdg8|\bpayment_livemode is (?:not )?true\b/i.test(sql))
   throw Error('Unexpected canonical boundary: '+name);
 return '-- Isolated test-mode derivative: '+name+'\n'+sql;
}
export function composeAuctionSandbox(){
 return ['begin;',file('auction-preview/00-isolation.sql'),...names.map(scoped),
   file('auction-preview/98-private-chat.sql'),file('auction-preview/99-preview-rpc.sql'),'commit;'].join('\n');
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1])process.stdout.write(composeAuctionSandbox());
