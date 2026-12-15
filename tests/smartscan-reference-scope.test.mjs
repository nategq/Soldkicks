import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {smartScanApprovedReferencesEnabled} from '../src/lib/smartscan-reference-scope.ts';

test('curated reference photos are independent of community learning and pinned to matching projects',()=>{
 const production='https://aloahvgxogdhyflipppr.supabase.co';
 const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
 const check=(VERCEL_ENV,NEXT_PUBLIC_SUPABASE_URL,SMARTSCAN_COMMUNITY_LEARNING)=>smartScanApprovedReferencesEnabled({VERCEL_ENV,NEXT_PUBLIC_SUPABASE_URL,SMARTSCAN_COMMUNITY_LEARNING});
 assert.equal(check('production',production,'off'),true);
 assert.equal(check('preview',sandbox),true);
 assert.equal(check('preview',production,'on'),false);
 assert.equal(check('production',sandbox,'on'),false);
 assert.equal(check('production','https://other.supabase.co','on'),false);
 assert.equal(check('development',production,'on'),false);
 assert.equal(check(undefined,undefined,'on'),false);
});

test('the public visual route uses approved views but still gates learning separately',()=>{
 const route=readFileSync(new URL('../src/app/api/smartscan/public/route.ts',import.meta.url),'utf8');
 assert.match(route,/const references=smartScanApprovedReferencesEnabled\(\)\s*\?await client\.rpc\('smartscan_visual_reference_matches'/);
 assert.match(route,/if\(smartScanCommunityEnabled\(\)\)\{\s*evidence=/);
 assert.match(route,/PGRST202/);
});

test('alternate reference staging is an explicit admin action with no catalog replacement',()=>{
 const source=readFileSync(new URL('../src/app/admin/catalog/page.tsx',import.meta.url),'utf8');
 const upload=source.slice(source.indexOf('async function saveApprovedAngle'),source.indexOf('function ApprovedAngleForm'));
 assert.match(upload,/await authorize\(\)/);
 assert.match(upload,/if\(!smartScanApprovedReferencesEnabled\(\)\)/);
 assert.match(upload,/photo_rights/);
 assert.match(upload,/normalizeScanVector/);
 assert.match(upload,/eq\('review_status','approved'\)/);
 assert.match(upload,/upsert:false/);
 assert.match(upload,/bucket\.download\(path\)/);
 assert.match(upload,/from\('smartscan_verified_angles'\)\.insert/);
 assert.doesNotMatch(upload,/\.from\('sneaker_catalog'\)[^;]*\.(?:update|upsert|delete)\(|Gemini/);
});
