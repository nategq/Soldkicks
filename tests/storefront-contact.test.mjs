import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read=(file)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const migration=read('supabase/migrations/20261207184100_storefront_contact_opt_in.sql');
const seller=read('src/app/sellers/[id]/SellerStorefront.tsx');
const action=read('src/app/sellers/[id]/storefront-contact-settings.ts');
const editor=read('src/app/sellers/[id]/StorefrontContactEditor.tsx');

test('storefront contact consent is explicit and resets when the address changes',()=>{
  assert.match(editor,/useState\(false\)/);
  assert.match(editor,/I control this exact address and want it visible/);
  assert.match(editor,/setBusiness\(event.target.value\);setApproved\(false\)/);
  assert.match(editor,/setSource\(event.target.value as StorefrontContactSource\);setApproved\(false\)/);
  assert.match(editor,/Hide public email/);
  assert.match(editor,/Remove saved email/);
  assert.match(editor,/existing SoldKicks messages/);
  assert.match(editor,/Open SoldKicks Mail/);
});

test('storefront contact editor uses only current actor and never exposes drafts on public pages',()=>{
  assert.match(action,/const actor=await viewer\(\)/);
  assert.match(action,/z.strictObject/);
  assert.doesNotMatch(action,/sellerId:z|owner:z|userId:z/);
  assert.match(action,/p_owner:actor.id/);
  assert.match(seller,/view==='settings'&&ownsStore/);
  assert.match(seller,/canEdit&&user&&from!=='official'/);
  assert.match(seller,/if\(!selected&&view!=='settings'\)/);
  assert.match(seller,/noStore\(\);\s+const contact=await admin\(\)/);
  assert.match(seller,/const catalog=/);
  assert.match(seller,/{selected\?<>[\s\S]*?<\/\>:<>\s+<StorefrontBrand[\s\S]*?publicEmail&&<a href=\{storefrontMailto/);
  assert.doesNotMatch(migration,/alter table public.marketplace_profiles/i);
  assert.match(migration,/enable row level security/i);
  assert.match(migration,/visible boolean not null default false/);
  assert.doesNotMatch(read('src/app/layout.tsx'),/storefront.contact/i);
  assert.doesNotMatch(read('src/lib/market.ts'),/storefront.contact/i);
});

test('the storefront never automatically reads Auth email, and an alias needs inbound proof',()=>{
  const publicSql=migration.match(/create function public.soldkicks_public_storefront_contact[\s\S]*?\$\$;/)[0];
  assert.doesNotMatch(publicSql,/auth\.users|\.email/);
  assert.match(publicSql,/c.visible is true and p.seller_verified is true/);
  assert.match(migration,/m.direction='inbound' and m.status='received'/);
  assert.match(migration,/after update of email,email_confirmed_at on auth.users/);
  assert.match(migration,/set visible=false/);
  assert.match(read('src/lib/storefront-contact.ts'),/encodeURIComponent\(email\)/);
});
