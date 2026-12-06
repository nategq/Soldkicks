import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('Cop or Drop is on DropWatch cards and member fit feedback is on both exact product detail routes',()=>{
  const cards=source('src/components/DropWatch.tsx');
  assert.equal((cards.match(/footwearCommunityEnabled\(\)&&<FootwearCommunityFeedback kind="release" id=\{drop.id\} compact\/>/g)??[]).length,2);
  assert.match(source('src/app/releases/[id]/page.tsx'),/<FootwearCommunityFeedback kind="release" id=\{drop.id\}\/>/);
  assert.match(source('src/app/footwear-library/[id]/page.tsx'),/<FootwearCommunityFeedback kind="catalog" id=\{product.id\}\/>/);
});

test('feedback route never uses privileged keys and rate/private boundaries live in the database',()=>{
  const api=source('src/app/api/footwear-community/route.ts');
  assert.match(api,/client.auth.getUser\(\)/);
  assert.match(api,/validRequestOrigin\(request\)/);
  assert.match(api,/communityJson\(request,2048\)/);
  assert.doesNotMatch(api,/SUPABASE_SERVICE_ROLE|admin\(\)/);
  const sql=source('supabase/migrations/20261206190000_footwear_community.sql');
  assert.match(sql,/primary key\(release_id,member_id\)/);
  assert.match(sql,/unique\(subject_kind,subject_id,member_id\)/);
  assert.match(sql,/grant execute on function public.footwear_community_write\(text,uuid,text,text,text\) to authenticated/);
  assert.match(sql,/community_public_revisions on public.footwear_community_revisions for select to anon,authenticated/);
  const live=sql.slice(sql.indexOf('create table public.footwear_community_revisions'),sql.indexOf('alter table public.footwear_community_revisions'));
  assert.doesNotMatch(live,/member_id|note|choice|timestamp/);
});

test('notes require private moderator review and render only as plain text',()=>{
  const panel=source('src/components/FootwearCommunityFeedback.tsx');
  const admin=source('src/app/admin/footwear-community/page.tsx');
  assert.match(panel,/cop:'Cop 🔥',drop:'Drop ❄️'/);
  assert.match(panel,/small:'Size Half Up',true:'Runs True to Size',large:'Size Half Down'/);
  assert.match(panel,/#community-fit/);
  assert.match(panel,/topic=eq\./);
  assert.match(panel,/document.hidden/);
  assert.doesNotMatch(panel,/dangerouslySetInnerHTML/);
  assert.match(admin,/isCommunityAdministrator\(user\)/);
  assert.match(admin,/await authorize\(\)/);
  assert.match(admin,/p_revision:parsed.revision/);
  assert.match(admin,/robots:\{index:false,follow:false\}/);
});
