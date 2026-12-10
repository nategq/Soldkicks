import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');

test('/library shares the catalog and canonical metadata and is linked in the Shop menu',()=>{
  const alias=read('../src/app/library/page.tsx');
  const main=read('../src/app/footwear-library/page.tsx');
  const nav=read('../src/components/SiteNavigation.tsx');
  assert.match(alias,/import FootwearLibraryPage, \{generateMetadata as footwearMetadata\} from '\.\.\/footwear-library\/page'/);
  assert.match(alias,/return footwearMetadata\(props\)/);
  assert.match(alias,/export default FootwearLibraryPage/);
  assert.doesNotMatch(alias,/\.from\(|\.rpc\(|redirect\(/);
  assert.match(main,/canonical:'https:\/\/soldkicks\.com\/footwear-library'/);
  assert.match(nav,/shop:\{label:'Shop'[\s\S]*?\{label:'Footwear Library™',href:'\/library'\}/);
  assert.match(nav,/!modelLibrary[\s\S]*?\{label:'Browse by Brand',href:'\/#browse-by-brand'\}/);
});

test('both review tiers enter the existing approved projection and never bypass checkout controls',()=>{
  const sql=read('../supabase/release-candidates/storefront-production.sql');
  const projection=sql.slice(sql.indexOf('create view public.footwear_library_identities'),sql.indexOf('revoke all on public.footwear_library_identities'));
  assert.match(projection,/c\.review_status='approved'/);
  assert.doesNotMatch(projection,/verified_by_admin/);
  const catalog=read('../src/app/footwear-library/[id]/page.tsx');
  assert.match(catalog,/id="library-sellers"/);
  assert.match(catalog,/\/marketplace\?listing=/);
});
