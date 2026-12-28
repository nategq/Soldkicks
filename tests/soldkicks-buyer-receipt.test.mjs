import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {soldKicksBuyerReceiptPdf,soldKicksReceiptRecord} from '../src/lib/soldkicks-buyer-receipt.mjs';

const orderId='947ef2f5-c6a7-4cd5-8ce3-f9fc86a4a1a1';
const buyerId='d1f2a2f2-c55e-4bb8-ae7e-d7889cd397ad';
const publicSellerId='07fea285-5eac-4c01-8b63-4a89bb950ee1';
const listingId='2fcff1de-a736-4501-a2cf-c4174a23d7bf';
const row={
  id:orderId,buyer_id:buyerId,seller_id:publicSellerId,listing_id:listingId,status:'awaiting_shipment',
  payment_livemode:true,stripe_session_id:'cs_live_OrderFixture123',
  stripe_payment_intent_id:null,is_official:true,amount_cents:16500,
  sneaker_title:'Exact sneaker (olive) \\ with café tag',sneaker_size:9.5,
  sneaker_size_system:'US',created_at:'2026-12-06T20:01:00+00:00',
};
const make=order=>soldKicksReceiptRecord({order,orderId,buyerId});

test('a PDF is evidence of a paid buyer-owned order, never a pending authorization or canceled/losing bid',()=>{
  assert.equal(make(row)?.live,true);
  assert.equal(make({...row,status:'pending'}),null);
  assert.equal(make({...row,status:'expired'}),null);
  assert.equal(make({...row,status:'canceled'}),null);
  assert.equal(make({...row,status:'lost'}),null);
  assert.equal(make({...row,buyer_id:'different'}),null);
  assert.equal(make({...row,id:listingId}),null);
  assert.equal(make({...row,amount_cents:0}),null);
  assert.equal(make({...row,stripe_session_id:null,stripe_payment_intent_id:null}),null);
  assert.equal(make({...row,stripe_session_id:'setup_buyer_attempt'}),null);
  assert.equal(make({...row,stripe_session_id:null,stripe_payment_intent_id:'pi_AuctionFixture',payment_livemode:null}),null);
  assert.equal(make({...row,stripe_session_id:null,stripe_payment_intent_id:'pi_AuctionFixture'})?.live,true);
  assert.equal(make({...row,payment_livemode:null})?.live,true);
  assert.equal(make({...row,payment_livemode:false}),null);
});

test('PDF uses only stored purchase details, recorded refunds and order identifiers; no placeholder tax, credentials or addresses',()=>{
  const receipt=soldKicksBuyerReceiptPdf(make(row),{caseStatus:'Refunded',officialRefundedCents:2500});
  const text=Buffer.from(receipt).toString('ascii');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.match(text,/Original purchase total/);
  assert.match(text,/\(\$165\.00\)/);
  assert.match(text,/\(\$25\.00\)/);
  assert.match(text,/\(Refunded\)/);
  assert.match(text,/\(US 9\.5\)/);
  assert.match(text,/support@soldkicks.com/);
  assert.ok(text.includes('SK-PROOF-'+orderId));
  assert.ok(text.includes('https://soldkicks.com/orders/'+orderId+'/receipt'));
  assert.match(text,/\/Subtype \/Image.*\/Width 108 \/Height 54/);
  assert.match(text,/masked payment method/);
  assert.match(text,/shipping, taxes, discounts and legal billing issuer/);
  assert.match(text,new RegExp(orderId));
  assert.match(text,new RegExp(listingId));
  assert.match(text,/Exact sneaker \\\(olive\\\) \\\\ with caf\\351 tag/);
  assert.doesNotMatch(text,/OrderFixture123|d1f2a2f2|07fea285|\$0\.00|card number|\(Paid date\)/);
  const wide=Buffer.from(soldKicksBuyerReceiptPdf(make({...row,sneaker_title:'W'.repeat(160)}))).toString('ascii');
  assert.ok(!/W{51}/.test(wide));
  const start=text.match(/startxref\n(\d+)\n%%EOF/)[1];
  assert.equal(text.slice(Number(start),Number(start)+4),'xref');
  for(const [i,hit] of [...text.matchAll(/^(\d{10}) 00000 n $/gm)].entries())
    assert.equal(text.slice(Number(hit[1]),Number(hit[1])+7),`${i+1} 0 obj`);
});

test('missing titles and refunds are explicit, test payments are clearly distinguished, and unsupported characters cannot break PDF',()=>{
  const record=make({...row,stripe_session_id:'cs_test_Fixture',payment_livemode:false,
    is_official:false,listing_id:null,sneaker_title:'👟',created_at:null,sneaker_size:null});
  const text=Buffer.from(soldKicksBuyerReceiptPdf(record,{caseStatus:'not-data',officialRefundedCents:400})).toString('ascii');
  assert.match(text,/SANDBOX TEST RECORD - NO REAL PAYMENT/);
  assert.match(text,/See the item snapshot on your SoldKicks order/);
  assert.match(text,/Public storefront/);
  assert.ok(text.includes('soldkicks.com/sellers/'+publicSellerId));
  assert.match(text,/Refund information is not recorded in this copy/);
  assert.match(text,/Not recorded in this copy/);
  assert.doesNotMatch(text,/Refunded|\$4\.00|\(Listing ID\)/);
});

const fake={user:{id:buyerId},order:row,reads:[],stripeCalls:0};
globalThis.soldKicksBuyerReceiptTests=fake;
const server='data:text/javascript,'+encodeURIComponent(`
const fake=globalThis.soldKicksBuyerReceiptTests;
export const viewer=async()=>fake.user;
export const stripeForMode=()=>{fake.stripeCalls++;return {checkout:{sessions:{retrieve:async()=>({
  livemode:true,mode:'payment',currency:'usd',metadata:{order_id:fake.order.id},payment_status:'paid',
  amount_total:fake.order.amount_cents,payment_intent:{latest_charge:{receipt_url:'https://pay.stripe.com/mock-receipt'}},
})}}};};
export const admin=()=>({from:table=>{
  const call={table,filters:{}};
  fake.reads.push(call);
  const query={select:columns=>{call.columns=columns;return query;},eq:(key,value)=>{call.filters[key]=value;return query;},
    in:(key,values)=>{call.filters[key]=values;return query;},maybeSingle:async()=>({data:table==='orders'
      ?fake.order?.buyer_id===call.filters.buyer_id&&call.filters.status.includes(fake.order?.status)?fake.order:null
      :table==='refund_cases'?{status:'Refunded'}:{refunded_cents:1000},error:null})};
  return query;
}});
`);
const multiEvidence='data:text/javascript,'+encodeURIComponent(`
const fake=globalThis.soldKicksBuyerReceiptTests;
export const readMultiSellerOrderEvidenceKey=()=>fake.multiKey??null;
export const multiSellerOrderEvidenceRuntime={observe:async input=>{
  fake.multiInput=input;
  return fake.multiProof;
}};
`);
const aliases={
  '@/lib/server':server,
  '@/lib/official-checkout-policy':new URL('../src/lib/official-checkout-policy.ts',import.meta.url).href,
  '@/lib/orders':new URL('../src/lib/orders.ts',import.meta.url).href,
  '@/lib/checkout-routing':new URL('../src/lib/checkout-routing.ts',import.meta.url).href,
  '@/lib/soldkicks-buyer-receipt.mjs':new URL('../src/lib/soldkicks-buyer-receipt.mjs',import.meta.url).href,
  '@/lib/soldkicks-multi-seller-order-evidence-http.mjs':multiEvidence,
  '@/lib/soldkicks-multi-seller-order-evidence-runtime':multiEvidence,
};
const hooks=registerHooks({resolve(specifier,context,next){
  return aliases[specifier]?{shortCircuit:true,url:aliases[specifier]}:next(specifier,context);
}});
let GET;
try{({GET}=await import('../src/app/orders/[id]/receipt/route.ts'));}
finally{hooks.deregister();}
const request=(query='',id=orderId)=>GET(new Request('https://soldkicks.test/orders/'+id+'/receipt'+query),{params:Promise.resolve({id})});

test('existing owned receipt route exposes a private PDF, uses only scoped reads, and never contacts Stripe for PDF',async()=>{
  const result=await request('?format=pdf');
  assert.equal(result.status,200);
  assert.equal(result.headers.get('Content-Type'),'application/pdf');
  assert.equal(result.headers.get('Cache-Control'),'private, no-store');
  assert.equal(result.headers.get('Referrer-Policy'),'no-referrer');
  assert.match(result.headers.get('Content-Disposition'),/attachment; filename="soldkicks-receipt-/);
  assert.match(await result.text(),/Recorded refund total/);
  assert.equal(fake.stripeCalls,0);
  assert.deepEqual(fake.reads.map(({table})=>table),['orders','refund_cases','official_order_details']);
  for(const {table,filters} of fake.reads)assert.equal(filters[table==='orders'?'id':'order_id'],orderId);
  assert.equal(fake.reads[0].filters.buyer_id,buyerId);
  assert.doesNotMatch(fake.reads.map(row=>row.columns).join(','),/email|address|shipping|payout|fee_cents|checkout_buyer_name/);
  const original=await request();
  assert.equal(original.status,303);
  assert.equal(original.headers.get('Location'),'https://pay.stripe.com/mock-receipt');
  assert.equal(fake.stripeCalls,1);
});

test('PDF endpoint denies signed-out users, sellers, mismatched ids, and unpaid orders without loading refund rows',async()=>{
  for(const [user,order,requestId] of [
    [null,row,orderId],[{id:'seller'},row,orderId],[{id:buyerId},row,'not-an-id'],
    [{id:buyerId},{...row,status:'pending'},orderId],[{id:buyerId},{...row,status:'expired'},orderId],
  ]){
    Object.assign(fake,{user,order,reads:[]});
    assert.equal((await request('?format=pdf',requestId)).status,404);
    assert.ok(fake.reads.every(({table})=>table==='orders'));
  }
  Object.assign(fake,{user:{id:buyerId},order:{...row,stripe_session_id:null},reads:[]});
  const insufficient=await request('?format=pdf');
  assert.equal(insufficient.status,409);
  assert.equal(insufficient.headers.get('Cache-Control'),'private, no-store');
  assert.match(await insufficient.text(),/existing Stripe receipt/);
  assert.equal(fake.stripeCalls,1);
  assert.equal(fake.reads.length,1);
});

test('existing buyer receipt route uses the dedicated evidence for independent live charges',async()=>{
 const charge={...row,stripe_session_id:null,stripe_payment_intent_id:'pi_IndependentFixture',payment_livemode:true};
 const before=fake.stripeCalls;
 Object.assign(fake,{user:{id:buyerId,email_confirmed_at:'2026-01-01',is_anonymous:false},order:charge,
   reads:[],multiKey:'fixture-dedicated-read-key',multiProof:{state:'captured',location:'https://pay.stripe.com/receipts/payment/fixture'}});
 try{
  const response=await request();
  assert.equal(response.status,303);
  assert.equal(response.headers.get('Location'),'https://pay.stripe.com/receipts/payment/fixture');
  assert.deepEqual(fake.multiInput,{key:'fixture-dedicated-read-key',orderId,
    viewer:{id:buyerId,emailVerified:true,isAnonymous:false},
    receiptFor:{intentId:charge.stripe_payment_intent_id,amountCents:charge.amount_cents}});
  assert.equal(fake.stripeCalls,before);
  fake.multiProof={state:'manual_review'};
  assert.equal((await request()).status,404);
  fake.user={id:'seller',email_confirmed_at:'2026-01-01',is_anonymous:false};
  assert.equal((await request()).status,404);
  assert.equal(fake.stripeCalls,before);
 }finally{delete fake.multiKey;delete fake.multiProof;}
});
