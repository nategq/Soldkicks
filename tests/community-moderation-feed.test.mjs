import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('recent community moderation is bounded and is server-credential only',()=>{
 const sql=read('supabase/migrations/20261206073500_community_production_text.sql');
 assert.match(sql,/m\.removed_at is null[\s\S]*limit 50/i);
 assert.match(sql,/revoke execute[\s\S]*from public,anon,authenticated/i);
 assert.match(sql,/grant execute[\s\S]*to service_role/i);
 const route=read('src/app/api/community/moderation/route.ts');
 assert.match(route,/community_moderation_recent/);
 assert.equal((route.match(/},true\);/g)??[]).length,2);
 const server=read('src/lib/community-server.ts');
 assert.match(server,/isCommunityAdministrator\(user\)\|\|!communityAdminConfigured\(\)/);
 assert.match(server,/const client=communityPhotoWriter\(\)/);
 assert.match(server,/if\(communityProductionEnabled\(\)\)return admin\(\);/);
 assert.match(sql,/activation\(id,enabled\) values\(true,false\)/);
 assert.match(sql,/select enabled from soldkicks_community_private.activation/);
});
