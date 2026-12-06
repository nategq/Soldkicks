import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('scheduled StockX calls still require provider and local hard caps',()=>{
  const source=read('src/lib/dropwatch-stockx-sync.ts');
  const gate=source.indexOf("DROPWATCH_STOCKX_PROVIDER_HARD_CAP_CONFIRMED!=='verified'");
  assert.ok(gate>0&&gate<source.indexOf("client.rpc('dropwatch_claim_stockx_exact'"));
  assert.match(source,/budget<1\|\|budget>30/);
  assert.match(source,/stockXPhotosLicensed\(\)&&process.env.DROPWATCH_STOCKX_SOURCE_LICENSE_CONFIRMED==='verified'/);
});
test('recent window adds no provider slots and keeps exact photo safeguards',()=>{
  const sql=read('supabase/migrations/20261206072500_dropwatch_recent_photo_backfill.sql');
  assert.match(sql,/bounds.today-6 and bounds.today/);
  assert.match(sql,/p_max not between 1 and 30/);
  assert.match(sql,/case when p_manual then 30 else 1 end/);
  assert.match(sql,/pg_advisory_xact_lock\(839531780\)/);
  assert.match(sql,/interval '7 days'/);
  assert.match(sql,/slot_number<=25/);
  assert.match(sql,/c.brand_key=r.brand_key and c.style_key=regexp_replace\(r.style_key/);
  assert.match(sql,/set stockx_image_url=/);
  assert.doesNotMatch(sql,/set\s+(colorway|release_date|retail_price_cents)/i);
});
