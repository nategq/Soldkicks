import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {footwearLibraryQuery,footwearLibraryReferenceUrl,isFootwearLibraryProductId,parseFootwearLibraryFilters} from '../src/lib/footwear-library-filters.ts';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');

test('library filters remain shareable through pagination, purchase-free availability and return navigation',()=>{
 const input={q:'Black & White',brand:'Nike',category:'sneakers',stock:'1',size:'10.5',system:'us',
  condition:'New',min:'120.15',max:'235.50',page:'3'};
 const f=parseFootwearLibraryFilters(input);
 assert.equal(f.offset,48);
 assert.equal(f.minRetail,12015);
 assert.equal(f.maxRetail,23550);
 assert.equal(f.sizeSystem,'US');
 const params=Object.fromEntries(new URLSearchParams(footwearLibraryQuery(f)));
 assert.deepEqual(parseFootwearLibraryFilters(params),f);
 assert.equal(new URLSearchParams(footwearLibraryQuery(f,1)).get('page'),null);
 assert.match(read('../src/app/footwear-library/[id]/page.tsx'),/footwearLibraryQuery\(f\)\+'#style-'/);
});

test('invalid ecommerce parameters and route IDs are checked before querying',()=>{
 const f=parseFootwearLibraryFilters({q:['Nike','Jordan'],min:'Infinity',max:'-123',page:'0',stock:'false',system:'??'});
 assert.equal(f.offset,0);
 assert.equal(f.query,'');
 assert.equal(f.minRetail,null);
 assert.equal(f.maxRetail,null);
 assert.equal(f.stock,false);
 assert.equal(f.sizeSystem,'');
 assert.equal(isFootwearLibraryProductId('51f272d8-7344-4ad4-b045-94f9abf18fd4'),true);
 assert.equal(isFootwearLibraryProductId('../private'),false);
});

test('library only displays approved catalog storage paths, never guessed or remote photos',()=>{
 const base='https://uorfkmptxsgwdkezacyc.supabase.co';
 assert.equal(footwearLibraryReferenceUrl('catalog/REF-1.jpeg',base),base+'/storage/v1/object/public/sneaker-photos/catalog/REF-1.jpeg');
 for(const path of [null,'https://example.com/other.jpg','catalog/../other.jpg','catalog/photo.jpg?x=y','inventory/photo.jpg']){
  assert.equal(footwearLibraryReferenceUrl(path,base),undefined);
 }
 assert.equal(footwearLibraryReferenceUrl('catalog/ref.jpg','http://example.com'),undefined);
});

test('public reads depend on restricted projections, with no forced sign in or camera route changes',()=>{
 const search=read('../src/app/footwear-library/page.tsx');
 const detail=read('../src/app/footwear-library/[id]/page.tsx');
 const client=read('../src/lib/footwear-library.ts');
 assert.match(search,/Search verified footwear, whether or not it’s for sale/);
 assert.match(search,/footwear-library\/suggest/);
 assert.match(search,/Entire Footwear Library/);
 assert.match(search,/In Stock Only/);
 assert.doesNotMatch(search,/seller_name|asking_price_cents|require\w*Account\(/);
 assert.match(detail,/Seller asking price/);
 assert.match(detail,/Original U.S. retail/);
 assert.match(detail,/\?listing=/);
 assert.match(detail,/noindex|index:false/);
 assert.match(client,/import 'server-only'/);
 assert.doesNotMatch(client,/\.from\(|payment_intent|createCheckout/);
 for(const rpc of ['search','brands','product']) assert.match(client,new RegExp('footwear_library_'+rpc));
});

test('sitemap uses verified keyset pages and is not enabled in the Preview',()=>{
 const index=read('../src/app/footwear-library/sitemap.xml/route.ts');
 const shard=read('../src/app/footwear-library/sitemap.xml/[prefix]/route.ts');
 assert.match(index,/footwearLibraryIndexable\(\)/);
 assert.match(shard,/footwearLibraryIndexable\(\)/);
 assert.match(shard,/readFootwearLibrarySitemap\(prefix,after,batchSize\)/);
 assert.match(shard,/Invalid sitemap keyset ordering/);
});

test('brand stays visible with search and detail return restores the matching result',()=>{
 const search=read('../src/app/footwear-library/page.tsx');
 const restore=read('../src/app/footwear-library/ReturnToResult.tsx');
 assert.match(search,/<h1>SoldKicks Footwear Library™<\/h1>/);
 assert.match(search,/Search Sneakers, Shoes, Boots &amp; More/);
 assert.ok(search.indexOf('name="brand"')<search.indexOf('More search filters'));
 assert.match(search,/Style code \/ SKU/);
 assert.match(search,/id=\{'style-'\+style.id\}/);
 assert.match(restore,/isFootwearLibraryProductId\(hash.slice\(7\)\)/);
 assert.match(restore,/scrollIntoView/);
 assert.match(restore,/link.focus\(\{preventScroll:true\}\)/);
});

test('only the exact home context returns to the expanded homepage search',()=>{
 const detail=read('../src/app/footwear-library/[id]/page.tsx');
 assert.match(detail,/const home=input.from==='home'/);
 assert.match(detail,/new URLSearchParams\(\{library:'1'\}\)/);
 assert.match(detail,/homeQuery\.set\('q',f.query\)/);
 assert.match(detail,/homeQuery\.set\('brand',f.brand\)/);
 assert.match(detail,/homeQuery\.set\('stock','1'\)/);
 assert.match(detail,/homeQuery\.toString\(\)\+'#footwear-library'/);
});
