import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buyerReceiptNoticeLink,buyerReceiptPath,hasLiveBuyerReceipt,recordedSellerBreakdown} from '../src/lib/order-receipt-link.mjs';
import {renderSoldKicksTransactionalEmail} from '../src/lib/soldkicks-transactional-email.mjs';

const id='e27f971b-44e4-41a1-872a-f3cc2d8c1701';
const paid={id,buyer_id:'buyer',seller_id:'seller',payment_livemode:true,stripe_session_id:'cs_live_FixtureOnly',
  status:'awaiting_shipment',amount_cents:13700,is_official:false,fee_cents:959};
const path='/orders/'+id+'/receipt?format=pdf';

test('only a recorded live settled order receives a first-party document link',()=>{
  assert.equal(buyerReceiptPath(id),path);
  assert.equal(buyerReceiptPath('//other.site/receipt'),null);
  assert.equal(hasLiveBuyerReceipt(paid),true);
  assert.equal(hasLiveBuyerReceipt({...paid,stripe_session_id:null,stripe_payment_intent_id:'pi_TestFixture'}),true);
  for(const patch of [{id:'../receipt'},{payment_livemode:false},{payment_livemode:null},{status:'pending'},
    {official_variant_sandbox:true},{stripe_session_id:'cs_test_Fixture',stripe_payment_intent_id:'pi_TestFixture'},
    {stripe_session_id:null,stripe_payment_intent_id:null},{amount_cents:-1}])assert.equal(hasLiveBuyerReceipt({...paid,...patch}),false);
});

test('old email retries preserve original payload and new paid purchase mail links to the same private PDF',()=>{
  const stable={subject:'Sale confirmed',title:'Order paid',message:'Payment verified.',
    href:'/profile?view=purchases#purchases',cta:'View order and receipt'};
  for(const date of [undefined,'invalid','2026-12-07T02:59:59Z']) {
    assert.deepEqual(renderSoldKicksTransactionalEmail({...stable,...buyerReceiptNoticeLink(paid,date)}),
      renderSoldKicksTransactionalEmail(stable));
  }
  assert.deepEqual(buyerReceiptNoticeLink({...paid,payment_livemode:false},'2026-12-07T03:00:00Z'),{});
  const content=renderSoldKicksTransactionalEmail({...stable,...buyerReceiptNoticeLink(paid,'2026-12-07T03:00:00Z')});
  assert.match(content.text,/Download proof of purchase: https:\/\/soldkicks.com\/orders\/[^/]+\/receipt\?format=pdf/);
  assert.match(content.html,/href="https:\/\/soldkicks.com\/orders\/[^/]+\/receipt\?format=pdf"/);
  assert.doesNotMatch(content.text,/cs_live_|stripe\.com/);
});

test('seller breakdown is original recorded fee and proven positive refund only, never invented net',()=>{
  assert.deepEqual(recordedSellerBreakdown(paid,null),{grossCents:13700,originalFeeCents:959,recordedRefundCents:null});
  const known={id,amount_cents:13700,buyer_spend_cents:12600};
  assert.deepEqual(recordedSellerBreakdown(paid,known),{grossCents:13700,originalFeeCents:959,recordedRefundCents:1100});
  assert.equal(recordedSellerBreakdown(paid,{...known,buyer_spend_cents:0}).recordedRefundCents,13700);
  for(const report of [{...known,id:'different'},{...known,buyer_spend_cents:13700},{...known,buyer_spend_cents:null}])
    assert.equal(recordedSellerBreakdown(paid,report).recordedRefundCents,null);
  for(const patch of [{is_official:true},{buyer_id:'seller'},{fee_cents:undefined},{fee_cents:15000}])
    assert.equal(recordedSellerBreakdown({...paid,...patch},known),null);
});

test('actual links and order fee lookups keep buyer and seller authorizations separate',async()=>{
  const get=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
  const [evidence,email,help,profile,purchases]=await Promise.all(['src/lib/order-receipt-evidence.ts','src/lib/email.ts',
    'src/app/orders/[id]/page.tsx','src/app/profile/page.tsx','src/app/profile/Purchases.tsx'].map(get));
  assert.match(evidence,/import 'server-only'/);
  assert.match(evidence,/\.eq\('buyer_id',buyerId\)\.in\('id',ids\.slice/);
  assert.match(evidence,/\.eq\('id',orderId\)\.eq\('seller_id',sellerId\)\.eq\('is_official',false\)/);
  assert.match(email,/if\(!data\|\|!orderNoticeEligible\(data,kind\)\)return 'skipped';[\s\S]*\.\.\.buyerReceiptNoticeLink\(data,jobCreatedAt\)/);
  assert.match(email,/sendOrderNotice\(client,job\.order_id,job\.kind,job\.created_at\)/);
  assert.match(help,/buyer\?buyerReceiptOrderIds\(user\.id,\[id\]\):null[\s\S]*!buyer\?sellerOrderBreakdown\(user\.id,id\):null/);
  assert.match(profile,/buyerReceiptOrderIds\(userId,[\s\S]*receiptOrderIds=\{receiptOrderIds\}/);
  assert.match(purchases,/verified&&!order\.official_variant_sandbox[\s\S]*pdf&&<a[\s\S]*Download proof of purchase/);
});
