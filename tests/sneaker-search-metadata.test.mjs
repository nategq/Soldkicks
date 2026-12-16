import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
const cleanSource=readFileSync(new URL('../src/lib/sneaker-search-metadata.ts',import.meta.url),'utf8');
const js=ts.transpileModule(cleanSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function evaluate(rows={}){
  const exports={};
  const makeQuery=(table)=>{
    const query=Object.fromEntries(['select','eq','ilike','is','or'].map(key=>[key,()=>query]));
    query.maybeSingle=async()=>({data:rows[table]??null});
    return query;
  };
  const modules={'@supabase/supabase-js':{createClient:()=>({from:makeQuery})},'./market':{formattedFootwearSize:n=>'US '+n},'./app-sharing':{appShareImage:{url:'/og.webp'}},'./storefront':{storefrontHref:n=>'/@'+n}};
  vm.runInNewContext(js,{exports,require:name=>modules[name],process:{env:{NEXT_PUBLIC_SUPABASE_URL:'test',NEXT_PUBLIC_SUPABASE_ANON_KEY:'test'}}});
  return exports;
}
const valid='06cf2e84-4b7b-4104-beb9-e14be2adc7d0';
test('bare marketplace indexes; filtering and invalid listing input canonicalize without indexing',async()=>{
  const {marketSeo}=evaluate();
  assert.equal(marketSeo({}).robots,undefined);
  for(const search of [{brand:'Nike'},{footwear:'men',page:'2'},{listing:'invalid'},{listing:[valid]}]){
    const result=await marketSeo(search);
    assert.equal(result.alternates.canonical,'/marketplace');
    assert.equal(result.robots.index,false);
  }
});
test('aliases canonicalize to public handle and details never assert checkout availability',async()=>{
  const {sellerSeo}=evaluate({marketplace_profiles:{id:valid,username:'boutique'},sneaker_listings:{brand:'Nike',model_name:'Dunk Low',us_size:9,condition:'VNDS',style_code_sku:'DD1391',photo_urls:['http://bad','https://example.com/pair.jpg']}});
  assert.equal((await sellerSeo({id:valid},{})).alternates.canonical,'/@boutique');
  assert.equal((await sellerSeo({handle:'%40boutique'},{view:'settings'})).robots.index,false);
  const item=await sellerSeo({handle:'%40boutique'},{listing:valid});
  assert.equal(item.title,'Nike Dunk Low · US 9 · VNDS');
  assert.equal(item.alternates.canonical,'/@boutique?listing='+valid);
  assert.equal(item.robots.index,false);
  assert.match(item.description,/DD1391/);
  assert.equal(item.openGraph.images[0].url,'https://example.com/pair.jpg');
});
