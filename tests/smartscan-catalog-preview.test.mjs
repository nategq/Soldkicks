import {createHash} from "node:crypto";
import assert from 'node:assert/strict';
import {normalizeCatalogSku} from '../src/lib/smartscan-manufacturer.mjs';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {assertSandbox,catalogPlanSummary,importSandbox,planCatalog,sandbox,sandboxReferenceCounts,verifiedProductUrl} from '../scripts/smartscan-catalog-preview.mjs';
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
test('expanded shortlist includes exact ASICS, Puma, Reebok, and current Nike/Jordan styles',()=>{
 const summary=catalogPlanSummary(planCatalog(seeds));
 assert.ok(summary.total>=49);
 for(const brand of ['ASICS','PUMA','Reebok','Nike','Jordan'])assert.ok(summary.byBrand[brand]>0);
 const puma='https://us.puma.com/us/en/pd/speedcat-og-sneakers/398846';
 assert.equal(verifiedProductUrl('PUMA',puma+'?swatch=01&utm_source=irrelevant#x','398846-01'),puma+'?swatch=01');
 assert.equal(verifiedProductUrl('PUMA',puma+'?swatch=01&swatch=02','398846-01'),'');
 assert.equal(verifiedProductUrl('PUMA',puma+'?swatch=02','398846-01'),'');
 assert.equal(verifiedProductUrl('PUMA',puma,'398846-01'),'');
 assert.equal(normalizeCatalogSku('398846_01'),'398846-01');
 assert.equal(verifiedProductUrl('Reebok','https://www.reebok.eu/en-gb/products/club-c-85-mens-sneaker-100000155-1017','100000155'),
  'https://www.reebok.eu/en-gb/products/club-c-85-mens-sneaker-100000155-1017');
});
test('automatic releases cannot claim an exact SKU using an arbitrary official launch page',()=>{
 const source_url='https://www.nike.com/launch/t/unrelated-shoe';
 assert.deepEqual(planCatalog([],[official({source_url})]),[]);
 assert.equal(planCatalog([{...official({source_url}),model:'Human verified built-in release',style_code:'AA1820-103'}]).length,1);
});
test('reference coverage is Sandbox-only, aggregate HEAD requests, and separates metadata from approved visual coverage',async()=>{
 let calls=0;
 const request=async(url,init)=>{
  calls++;
  assert.ok(url.startsWith(sandbox+'/rest/v1/sneaker_catalog?select=id'));
  assert.equal(init.method,'HEAD');
  assert.equal(init.redirect,'error');
  assert.equal(init.headers.Prefer,'count=exact');
  const total=url.includes('image_embedding')?1:url.includes('reference_photo_path')?2:url.includes('review_status')?30:35;
  return new Response(null,{headers:{'content-range':'0-0/'+total}});
 };
 await assert.rejects(sandboxReferenceCounts({url:'https://aloahvgxogdhyflipppr.supabase.co',key,request}));
 assert.equal(calls,0);
 const actual=await sandboxReferenceCounts({url:sandbox,key,request});
 assert.equal(calls,5);
 assert.deepEqual(actual,{total:35,approved:30,withApprovedPhoto:2,compatibleEmbeddings:1,withPhotoAndEmbedding:1});
 await assert.rejects(sandboxReferenceCounts({url:sandbox,key,request:async()=>new Response(null)}));
});

test('recent release additions are exact and do not invent US MSRP',()=>{
 const plan=new Map(planCatalog(seeds).map(item=>[item.style_code,item]));
 const current={'IR1944-102':19000,'IQ0431-300':null,HP4158:null,HP4712:null,
  '1203B348-020':19000,'1203B346-100':18000,'1203B167-001':19000,'1203B167-020':19000};
 for(const [sku,price] of Object.entries(current)){
  assert.equal(plan.get(sku)?.retail_price_cents,price);
 }
});

test('boot batch keeps similar footwear variants as distinct catalog identities',()=>{
 const plan=new Map(planCatalog(seeds).map(item=>[item.style_code,item]));
 assert.ok(plan.size>=58);
 const skus=['TB010061713','TB110061713','TB010073001','IV7693-001','865031-009','DD2858-200',
  'VN000Y623N1','VN000D5IB8C','CT8529-105','M2002RBK','JI0079'];
 for(const sku of skus){
  assert.equal(plan.get(sku)?.style_code,sku);
  assert.equal(plan.get(sku)?.retail_price_cents,sku==='CT8529-105'?21500:sku==='IV7693-001'?20000:null);
  assert.ok(!('reference_photo_path' in plan.get(sku)));
 }
 assert.notEqual(plan.get('VN000Y623N1').model,plan.get('VN000D5IB8C').model);
 assert.notEqual(plan.get('IV7693-001').model,plan.get('865031-009').model);
});

test('licensed Thorogood fixture belongs to one exact code and its 512-dimensional reference checksum matches',()=>{
 const code='804-4200';
 const plan=planCatalog(seeds).filter(row=>row.style_code===code);
 assert.equal(plan.length,1);
 const source='https://thorogoodusa.com/american-heritage-6-tobacco-safety-toe-moc-toe-maxwear-wedge-804-4200/';
 assert.equal(verifiedProductUrl('Thorogood',source,code),source);
 assert.equal(verifiedProductUrl('Thorogood',source,'804-4201'),'');
 assert.equal(verifiedProductUrl('Thorogood','https://thorogoodusa.com.evil.example/boot-804-4200/',code),'');

 const base=new URL('../data/smartscan/references/',import.meta.url);
 const file=readFileSync(new URL('THOROGOOD-804-4200-0-shoe.jpg',base));
 const entry=JSON.parse(readFileSync(new URL('thorogood-804-4200.json',base),'utf8'));
 assert.equal(createHash('sha256').update(file).digest('hex'),entry.sha256);
 assert.equal(entry.embedding.length,512);
 assert.ok(entry.embedding.every(Number.isFinite));
 assert.ok(Math.hypot(...entry.embedding)>0.01);
});

test('catalog enrichment keeps editorial exceptions seed-only and preserves asset provenance', async () => {
 const {catalogCoverage}=await import('../scripts/smartscan-catalog-coverage.mjs');
 const coverage=await catalogCoverage();
 assert.equal(coverage.identities,seeds.length);
 assert.equal(coverage.with_size_barcode_evidence,0);
 const byStyle=new Map(coverage.styles.map(row=>[row.style_code,row]));
 for(const code of ['DD1391-101','DN3707-100','DX2454-106','DC1788-029','804-4200']){
  assert.ok(byStyle.get(code).reference_photos[0].sha256);
  assert.ok(byStyle.get(code).reference_photos[0].attribution);
 }
 assert.equal(byStyle.get('DD1391-101').us_msrp_cents,11500);
 const adidas=seeds.find(row=>row.style_code==='IH5564');
 assert.match(byStyle.get('IH5564').manufacturer_source,/^https:\/\/news\.adidas\.com\//);
 assert.equal(byStyle.get('IH5564').reference_photos.length,0);
 const release={...adidas,published:true,status:'confirmed',feed_revision:1};
 assert.deepEqual(planCatalog([], [release]),[]);
 assert.deepEqual(planCatalog([{...adidas,style_code:'IH5565'}]),[]);
 assert.deepEqual(planCatalog([{...adidas,brand:'Nike'}]),[]);
});

test('Timberland wheat variants keep original and newer complete style codes separate', () => {
 const byStyle=new Map(planCatalog(seeds).map(row=>[row.style_code,row]));
 for(const [legacy,current] of [
  ['TB010061713','TB110061713'], ['TB010361713','TB110361713'],
  ['TB012909713','TB112909713'], ['TB012709713','TB112709713'], ['TB012809713','TB112809713'],
  ['TB010073001','TB110073001'],
 ]){
  assert.equal(byStyle.get(legacy).brand,'Timberland');
  assert.equal(byStyle.get(current).brand,'Timberland');
  for(const code of [legacy,current])assert.match(byStyle.get(code).description,new RegExp(code+'$'));
 }
 assert.equal(byStyle.get('TB010061713').colorway,'Wheat Nubuck');
 assert.equal(byStyle.has('10061'),false);
});
