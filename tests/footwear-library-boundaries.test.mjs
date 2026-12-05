import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {stripTypeScriptTypes} from 'node:module';
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const rollout=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source('src/lib/footwear-library-rollout.ts'))).toString('base64'));

test('Library Preview is limited to the isolated Sandbox and always noindex',()=>{
 const url='https://uorfkmptxsgwdkezacyc.supabase.co';
 assert.equal(rollout.footwearLibraryEnabled({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:url}),true);
 assert.equal(rollout.footwearLibraryEnabled({VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:url}),false);
 assert.equal(rollout.footwearLibraryEnabled({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}),false);
 assert.equal(rollout.footwearLibraryEnabled({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:url,FOOTWEAR_LIBRARY_PREVIEW_DISABLED:'true'}),false);
 assert.equal(rollout.footwearLibraryIndexable(),false);
});

test('Suggesting a model does not publish a product, listing, embedding or stock change',()=>{
 const endpoint=source('src/app/api/footwear-library/suggestions/route.ts');
 const sql=source('supabase/sandbox-migrations/20261205111030_footwear_library_suggestions.sql').replace(/^\s*--.*$/gm,'');
 assert.match(endpoint,/footwear_library_suggest/);
 assert.match(endpoint,/\.strict\(\)/);
 assert.doesNotMatch(endpoint,/smartscan_record_learning_feedback|public_smartscan_feedback|image|embedding|stripe/i);
 assert.match(sql,/insert into public\.footwear_library_suggestions/);
 assert.doesNotMatch(sql,/(?:insert into|delete from|update|truncate)\s+public\.(?:sneaker_catalog|sneaker_listings|official_inventory|smartscan_learning_votes)/i);
 assert.match(sql,/revoke all on function public\.footwear_library_suggest.*from public,anon,authenticated/);
});
