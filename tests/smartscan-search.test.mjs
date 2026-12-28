import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  normalizeStyleCode,styleCodeAliases,tokenizeSearchQuery,scoreCatalogMatch,
  rankCatalogMatches,validateSearchFilters,catalogRowPassesFilters,combineVisualMatches,
} from '../src/lib/smartscan-search.mjs';
import {confidenceReason} from '../src/lib/smartscan-camera-first.mjs';
import {validateSeedCanaryManifest,isSafeSeedPhotoPath} from '../src/lib/smartscan-seed-policy.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const row=(id,brand,model,colorway,style_code,extra={})=>({id,brand,model,colorway,style_code,...extra});

test('style-code normalization collapses separator and case variants',()=>{
  for(const value of ['DD1391-100','DD1391_100','DD1391 100','dd1391.100','DD1391/100','DD1391100'])
    assert.equal(normalizeStyleCode(value),'DD1391100',value);
  assert.equal(normalizeStyleCode('398846_01'),'39884601');
  assert.equal(normalizeStyleCode(''), '');
  assert.equal(normalizeStyleCode(null),'');
  assert.equal(normalizeStyleCode('---'),'');
});

test('style-code aliases keep the stored form first and stay bounded',()=>{
  assert.deepEqual(styleCodeAliases('398846_01').slice(0,2),['398846_01','398846-01']);
  assert.deepEqual(styleCodeAliases('DD1391-100'),
    ['DD1391-100','DD1391_100','DD1391 100','DD1391.100','DD1391/100','DD1391100']);
  assert.deepEqual(styleCodeAliases('dd1391.100')[0],'dd1391.100');
  assert.ok(styleCodeAliases('DD1391 100').includes('DD1391-100'));
  assert.deepEqual(styleCodeAliases('B75806'),['B75806']);
  assert.deepEqual(styleCodeAliases(''),[]);
  assert.ok(styleCodeAliases('A-B-C-D-E-F').length<=8);
});

test('tokenizer keeps model digits, drops noise, dedupes',()=>{
  assert.deepEqual(tokenizeSearchQuery('Nike Dunk Panda'),['nike','dunk','panda']);
  assert.deepEqual(tokenizeSearchQuery('Air Jordan 1'),['air','jordan','1']);
  assert.deepEqual(tokenizeSearchQuery('dunk dunk DUNK'),['dunk']);
  assert.deepEqual(tokenizeSearchQuery('White/Black'),['white','black']);
  assert.deepEqual(tokenizeSearchQuery(''),[]);
});

const catalog=[
  row('panda','Nike','Dunk Low Retro','White/Black Panda','DD1391-100'),
  row('grey','Nike','Dunk Low Retro','Grey Fog','DD1391-103'),
  row('af1','Nike','Air Force 1','White','CW2288-111'),
  row('samba','adidas','Samba OG','Core Black/White','B75806'),
];

test('tokenized ranking covers brand, model and colorway together',()=>{
  assert.equal(rankCatalogMatches(catalog,'Nike Dunk Panda')[0].id,'panda');
  assert.equal(rankCatalogMatches(catalog,'Panda')[0].id,'panda','colorway-only query');
  assert.equal(rankCatalogMatches(catalog,'grey fog dunk')[0].id,'grey');
  assert.equal(rankCatalogMatches(catalog,'samba black')[0].id,'samba');
  assert.deepEqual(rankCatalogMatches(catalog,'zzzz'),[]);
});

test('exact normalized style code outranks phrase and token matches',()=>{
  for(const query of ['DD1391_100','DD1391 100','dd1391.100','DD1391100'])
    assert.equal(rankCatalogMatches(catalog,query)[0].id,'panda',query);
  assert.ok(scoreCatalogMatch(catalog[0],'DD1391100')>scoreCatalogMatch(catalog[0],'Nike Dunk Panda'));
});

test('confirmations are only a tiebreak, never a ranking override',()=>{
  const twins=[row('a','Nike','Dunk Low','White','AAAA-1'),row('b','Nike','Dunk Low','White','BBBB-2')];
  assert.equal(rankCatalogMatches(twins,'dunk low',new Map([['b',500]]))[0].id,'b');
  const better=[row('a','Nike','Dunk Low Panda','White','AAAA-1'),row('b','Nike','Dunk Low','White','BBBB-2')];
  assert.equal(rankCatalogMatches(better,'dunk panda',new Map([['b',100000]]))[0].id,'a');
});

test('search filters validate taxonomy and release-date ranges',()=>{
  assert.deepEqual(validateSearchFilters({category:'Boots'}).filters,
    {category:'boots',releaseFrom:null,releaseTo:null});
  assert.ok(validateSearchFilters({category:'jordan'}).errors.length);
  assert.deepEqual(validateSearchFilters({releaseYear:2026}).filters,
    {category:null,releaseFrom:'2026-01-01',releaseTo:'2026-12-31'});
  assert.ok(validateSearchFilters({releaseYear:26}).errors.length);
  assert.ok(validateSearchFilters({releaseFrom:'2026-02-30'}).errors.length,'not a real date');
  assert.ok(validateSearchFilters({releaseFrom:'2027-01-01',releaseTo:'2026-01-01'}).errors.length);
  assert.deepEqual(validateSearchFilters({}).errors,[]);
  assert.deepEqual(validateSearchFilters({releaseYear:2026,releaseFrom:'2026-06-01'}).filters.releaseFrom,'2026-06-01');
});

test('rows without recorded category/date never pass a filter on them',()=>{
  const filters={category:'boots',releaseFrom:'2026-01-01',releaseTo:'2026-12-31'};
  assert.equal(catalogRowPassesFilters(
    {footwear_category:'boots',release_date:'2026-06-01'},filters),true);
  assert.equal(catalogRowPassesFilters(
    {footwear_category:null,release_date:'2026-06-01'},filters),false);
  assert.equal(catalogRowPassesFilters(
    {footwear_category:'boots',release_date:null},filters),false);
  assert.equal(catalogRowPassesFilters(
    {footwear_category:'sneakers',release_date:'2026-06-01'},filters),false);
  assert.equal(catalogRowPassesFilters({}, {category:null,releaseFrom:null,releaseTo:null}),true);
});

test('multi-angle visual rows combine best score per identity',()=>{
  const combined=combineVisualMatches([
    [{catalog_id:'a',similarity:.86},{catalog_id:'b',similarity:.91}],
    [{catalog_id:'a',similarity:.93,reference_photo_path:'catalog/a.webp'}],
    [{catalog_id:'c',similarity:Number.NaN}],
  ]);
  assert.deepEqual(combined.map(item=>[item.catalog_id,item.similarity]),[['a',.93],['b',.91]]);
  assert.equal(combined[0].reference_photo_path,'catalog/a.webp');
  assert.deepEqual(combineVisualMatches([]),[]);
});

test('confidence reasons cover every matchReason',()=>{
  assert.equal(confidenceReason({method:'barcode'}),'Matched by barcode');
  assert.equal(confidenceReason({method:'style_code'}),'Matched by box label');
  assert.equal(confidenceReason({method:'label'}),'Matched by box label');
  assert.equal(confidenceReason({method:'visual'}),'Visual match — confirm the details');
  assert.equal(confidenceReason({method:'similar'}),'Similar styles — pick yours');
  assert.match(confidenceReason({method:'search'}),/search result/);
  assert.equal(confidenceReason({method:'none'}),'Confirm the details');
});

const canaryItem=(overrides={})=>({
  brand:'Nike',styleCode:'DD1391-100',photoPath:'catalog/dd1391-100.webp',
  exactSkuVerified:true,rightsSurfaces:['catalog_display','derived_embedding'],
  rightsBasis:'Own photo',...overrides,
});
const manifest=(items,overrides={})=>({
  reviewerId:'admin-1',
  rollbackNote:'Delete seeded pending rows and provenance for these style codes.',
  items,...overrides,
});

test('seed canary manifest: valid 1-3 SKU rights-confirmed batch passes',()=>{
  assert.deepEqual(validateSeedCanaryManifest(manifest([canaryItem()])),
    {valid:true,errors:[],held:[]});
  assert.equal(validateSeedCanaryManifest(manifest([
    canaryItem(),canaryItem({styleCode:'CW2288-111',photoPath:'releases/cw2288-111.jpg'}),
  ])).valid,true);
});

test('seed canary manifest: size, rights, attestation, reviewer, rollback enforced',()=>{
  assert.equal(validateSeedCanaryManifest(manifest([])).valid,false);
  assert.equal(validateSeedCanaryManifest(manifest([1,2,3,4].map(n=>
    canaryItem({styleCode:'SKU-'+n,photoPath:'catalog/sku-'+n+'.webp'})))).valid,false);
  assert.equal(validateSeedCanaryManifest(manifest([
    canaryItem({rightsSurfaces:['catalog_display']})])).valid,false,'embedding rights required');
  assert.equal(validateSeedCanaryManifest(manifest([
    canaryItem({exactSkuVerified:false})])).valid,false);
  assert.equal(validateSeedCanaryManifest(manifest([canaryItem()],{reviewerId:null})).valid,false);
  assert.equal(validateSeedCanaryManifest(manifest([canaryItem()],{rollbackNote:''})).valid,false);
  assert.equal(validateSeedCanaryManifest(manifest([canaryItem()],{authenticityClaim:true})).valid,false);
});

test('seed canary manifest: duplicate style codes and unsafe paths held/rejected',()=>{
  const dup=validateSeedCanaryManifest(manifest([
    canaryItem(),canaryItem({styleCode:'DD1391100',photoPath:'catalog/other.webp'}),
  ]));
  assert.equal(dup.valid,false);
  assert.deepEqual(dup.held,[{styleCode:'DD1391100',reason:'duplicate_style_code'}]);
  for(const photoPath of ['https://example.com/shoe.jpg','catalog/../secret.webp',
    '/catalog/shoe.webp','stockx/shoe.jpg','catalog/shoe.gif'])
    assert.equal(isSafeSeedPhotoPath(photoPath),false,photoPath);
  assert.equal(isSafeSeedPhotoPath('catalog/dd1391-100.webp'),true);
  assert.equal(validateSeedCanaryManifest(manifest([
    canaryItem({photoPath:'https://images.stockx.com/shoe.jpg'})])).valid,false);
});

test('public route wires colorway search, filters, matchReason, multi-angle',()=>{
  const route=read('src/app/api/smartscan/public/route.ts');
  assert.match(route,/colorway\.ilike/);
  assert.match(route,/tokenizeSearchQuery/);
  assert.match(route,/rankCatalogMatches\(rows,term,rank\)\.slice\(0,6\)/);
  assert.match(route,/validateSearchFilters/);
  assert.match(route,/footwear_category/);
  assert.match(route,/release_date/);
  assert.match(route,/embeddings:z\.array\(embeddingInput\)\.min\(1\)\.max\(3\)/);
  assert.match(route,/angleEmbeddings\.length>3/);
  assert.match(route,/combineVisualMatches\(await Promise\.all\(vectors\.map\(visualRows\)\)\)/);
  assert.match(route,/selectVisualCatalogMatch\(data,preview\)/,'thresholds unchanged');
  for(const reason of ['style_code','barcode','visual','similar','search','none'])
    assert.ok(route.includes("'"+reason+"'"),'matchReason '+reason);
  assert.doesNotMatch(route,/is authentic|verified authentic|authenticity (?:verified|confirmed)/i);
});

test('scanner shows the server match reason instead of assuming visual',()=>{
  const scanner=read('src/app/scan/scanner.tsx');
  assert.match(scanner,/matchReason:result\.matchReason/);
  assert.match(scanner,/method:selected\?\.matchReason/);
  assert.doesNotMatch(scanner,/method:current\.source==='catalog'\?'visual'/);
  const lookup=read('src/app/scan/live-lookup.ts');
  assert.match(lookup,/ScanMatchReason='style_code'\|'barcode'\|'visual'\|'similar'\|'search'\|'none'/);
});
