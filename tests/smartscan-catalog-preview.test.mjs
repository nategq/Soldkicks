import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {assertSandbox,importSandbox,planCatalog,sandbox,verifiedProductUrl} from '../scripts/smartscan-catalog-preview.mjs';
const seeds=JSON.parse(readFileSync(new URL('../data/smartscan/trusted-sku-seeds.json',import.meta.url),'utf8'));
const official=overrides=>({brand:'Nike',style_code_sku:'AA1820-103',model_name:'Sample Nike',status:'confirmed',published:true,feed_revision:1,
 source_url:'https://www.nike.com/t/sample/AA1820-103',...overrides});
const key='sb_secret_this_is_fake_for_tests_93939';
test('manufacturer shortlist includes all checked SKU rows with no barcode, license, or visual assertions',()=>{
 const plan=planCatalog(seeds);
 assert.equal(plan.length,seeds.length);
 assert.ok(plan.length>=15);
 assert.equal(plan[0].style_code,'CW2288-111');
 assert.ok(plan.some(row=>row.style_code==='CT8012-900'));
 for(const row of plan){
  assert.equal(row.review_status,'approved');
  for(const forbidden of ['photo_url','image_embedding','reference_photo_path','barcode'])assert.ok(!(forbidden in row));
 }
});
test('only ranked, review-approved, exact manufacturer data enters the import',()=>{
 const rows=[official(),official({style_code_sku:'BB1820-104',status:'rumored'}),
  official({style_code_sku:'CC1820-105',published:false}),official({style_code_sku:'DD1820-106',feed_revision:0}),
  official({style_code_sku:'EE1820-107',source_url:'https://stockx.com/t/sample/EE1820-107'}),
  official({style_code_sku:'FF1820-108',source_url:'https://www.nike.com/launch/upcoming'})];
 const plan=planCatalog(seeds,rows);
 assert.deepEqual(plan.slice(seeds.length).map(row=>row.style_code),['AA1820-103']);
 assert.equal(verifiedProductUrl('Nike','https://www.nike.com.evil.example/t/fake/AA1820-103','AA1820-103'),'');
 assert.equal(verifiedProductUrl('Nike','https://www.nike.com/t/sample/AA1820-1034','AA1820-103'),'');
 assert.equal(verifiedProductUrl('Nike','https://x:y@www.nike.com/t/sample/AA1820-103','AA1820-103'),'');
});
test('provenance preserves curated entries and cross-brand identity conflicts are withheld',()=>{
 const base={style_code:'AA1820-103',brand:'Nike',model:'First verified name',source_url:'https://www.nike.com/t/sample/AA1820-103'};
 assert.equal(planCatalog([base],[official()])[0].model,'First verified name');
 const collision={...base,brand:'adidas',source_url:'https://www.adidas.com/us/shoe/AA1820-103.html'};
 assert.deepEqual(planCatalog([base,collision],[official()]),[]);
});
test('apply requires the dedicated sandbox; insert-only writes are replay-safe',async()=>{
 assert.throws(()=>assertSandbox('https://aloahvgxogdhyflipppr.supabase.co',key));
 assert.throws(()=>assertSandbox(sandbox,'pk_test_public_test'));
 let writes=0;
 const request=async(url,init)=>{
  assert.ok(url.startsWith(sandbox+'/rest/v1/'));
  assert.equal(init.redirect,'error');
  if(url.includes('releases?'))return Response.json([]);
  writes++;
  assert.equal(init.method,'POST');
  assert.equal(init.headers.Prefer,'return=minimal');
  return Response.json({code:'23505'},{status:409});
 };
 assert.deepEqual(await importSandbox({url:sandbox,key,seeds:seeds.slice(0,1),request}),{planned:1,inserted:0,existing:0});
 assert.equal(writes,0);
 assert.deepEqual(await importSandbox({url:sandbox,key,seeds:seeds.slice(0,1),request,apply:true}),{planned:1,inserted:0,existing:1});
 assert.equal(writes,1);
});
