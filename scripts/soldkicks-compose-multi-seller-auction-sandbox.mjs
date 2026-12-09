// Offline SQL compiler. Does not connect, install, provision a credential or seed a provider.
import {readFileSync} from 'node:fs';
const source=x=>readFileSync(new URL('../supabase/release-candidates/'+x,import.meta.url),'utf8');
const schemas=['due-round','writer','pipeline','durable-settlement','order-handoff','stock-gate','legacy-fence',
 'pilot-host','buyer-setup','buyer-shipping','terminal-entry','terminal-release','actor-projection','winner-authentication'];
const schema='soldkicks_auction_multi_test';
const prefix='soldkicks_auction_multi_test_';
const tables='marketplace_profiles|soldkicks_live_direct_seller_pilot|live_streams|sneaker_listings|orders|bids|live_bid_holds';
const logic='ensure_marketplace_live_access|marketplace_listing_allows_new_trade|marketplace_account_is_banned|marketplace_user_trade_restricted';
const publicKnown=new RegExp('public\\.('+tables+'|'+logic+')\\b','g');
function one(sql,needle,option){
 if(sql.split(needle).length!==2)throw new Error('Unexpected isolated SQL transformation: '+needle+' ['+sql.split(needle).length+']');
 return sql.replace(needle,()=>option);
}
function scoped(name){
 let sql=source('soldkicks-live-direct-auction-'+name+'.sql').replace(/^(?:begin|commit);[ \t]*$/gim,'');
 sql=sql.replace(/\bsoldkicks_auction_(?!direct\b)/g,prefix)
   .replace(publicKnown,schema+'.$1')
   .replace(/\bsoldkicks_auction_direct\b/g,schema)
   .replace(/cs_live_/g,'cs_test_');
 sql=sql.replaceAll("and seller_account<>'acct_1UhWcfL3kS8Xmdg8'",()=>"and seller_account~'^acct_[A-Za-z0-9]{4,120}$'");
 if(name==="actor-projection")sql=one(sql,"p_account<>'acct_1UhWcfL3kS8Xmdg8'","p_account not in (select platform from "+schema+".scope)");
 if(name==='due-round')sql=one(sql,'check(livemode)','check(not livemode)');
 if(name==='writer'){
  sql=one(sql,'1000,1000,0,true)','1000,1000,0,false)');
  sql=one(sql,'1000,1000,0,true,p_checked_at)','1000,1000,0,false,p_checked_at)');
 }
 if(name==='order-handoff')sql=one(sql,"snap.shipping->>'name',true,false,false","snap.shipping->>'name',false,false,false");
 if(name==='winner-authentication'){
  sql=one(sql,"and c.seller_id='9ed2292f-23c8-45e7-befd-1af15b9d43f6'::uuid and c.seller_account='acct_1Uk6uMQ6vSdwFPCm'","and s.round_id=c.round_id");
  sql=one(sql,'select public.'+prefix+'read_exact_claim(c.round_id,c.claim_key)',
   "select public."+prefix+"read_exact_claim(c.round_id,c.claim_key)||jsonb_build_object('roomId',p_room)");
 }
 sql=sql.replace(/\bpayment_livemode is (not )?true\b/g,(_m,not)=>'payment_livemode is '+(not??'')+'false');
 const forbidden=new RegExp('\\bpublic\\.(?!'+prefix+')\\w|\\bauth\\.|\\bcs_live_|acct_1UhWcfL3kS8Xmdg8|acct_1Uk6uMQ6vSdwFPCm|\\bpayment_livemode is (?:not )?true','i');
 if(forbidden.test(sql))throw Error('Unexpected multi-seller Sandbox boundary: '+name);
 return '-- Test-only canonical derivative: '+name+'\n'+sql;
}
export function composeMultiSellerAuctionSandbox(){
 return ['begin;',source('auction-multi-seller-sandbox/00-isolation.sql'),...schemas.map(scoped),
  one(source('auction-multi-seller-sandbox/99-transport.sql'),'-- Grant only the already reviewed',
  source('auction-multi-seller-sandbox/98-browser.sql')+'\n-- Grant only the already reviewed'),source('auction-multi-seller-sandbox/101-close-empty-round.sql'),
  source('auction-multi-seller-sandbox/102-setup-only-bids.sql'),'commit;'].join('\n');
}
if(process.argv[1]&&new URL(import.meta.url).pathname===process.argv[1])
 process.stdout.write(composeMultiSellerAuctionSandbox());
