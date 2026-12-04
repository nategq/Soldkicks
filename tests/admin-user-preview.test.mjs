import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  exitUserPreviewHref,publicUserPreviewImage,userPreviewDirectoryContext,userPreviewHref,userPreviewId,userPreviewListingPage,userPreviewView,
} from '../src/lib/admin-user-preview-policy.ts';

const id='a0000000-1111-4111-8111-000000000001';

test('preview links stay within the admin section and Exit restores the exact admin profile',()=>{
  const context=userPreviewDirectoryContext('sellers','3');
  assert.equal(userPreviewHref(id,'seller',context),'/admin/view-as/'+id+'?view=seller&directoryRole=sellers&directoryPage=3');
  assert.equal(userPreviewHref(id,'storefront',context,2),'/admin/view-as/'+id+'?view=storefront&directoryRole=sellers&directoryPage=3&listingPage=2');
  assert.equal(exitUserPreviewHref(id,context),'/admin?tab=users&directoryUser='+id+'&directoryRole=sellers&directoryPage=3#users');
  assert.throws(()=>userPreviewHref('//elsewhere.example','buyer'));
  assert.equal(userPreviewId(id.toUpperCase()),id);
  assert.equal(userPreviewView('settings'), 'buyer');
  assert.equal(userPreviewListingPage('Infinity'),1);
  assert.equal(userPreviewListingPage('2'),2);
  assert.deepEqual(userPreviewDirectoryContext('/outside?admin=true','0'),{role:'all',page:'1'});
});

test('preview images never load signed/private storage, arbitrary schemes or third-party URLs',()=>{
  const storage='https://fixtures.example.supabase.co';
  const path='/storage/v1/object/public/sneaker-photos/gallery/cover.webp';
  assert.equal(publicUserPreviewImage('/sold-kicks-mark.webp',storage),'/sold-kicks-mark.webp');
  assert.equal(publicUserPreviewImage(storage+path,storage),storage+path);
  for(const url of [
    'https://tracking.example'+path,storage+path+'?token=secret',storage+path+'#anchor',
    storage+'/storage/v1/object/sign/sneaker-photos/private.png',storage+'/storage/v1/object/public/members/private.png',
    'javascript:alert(1)','//tracking.example/fixture.webp','/api/admin/fixture.webp',storage+path+'/../../unknown/file.webp',
  ])assert.equal(publicUserPreviewImage(url,storage),null,url);
});

test('preview target data is read only after verifying the actual administrator',()=>{
  const source=readFileSync(new URL('../src/lib/admin-user-preview.ts',import.meta.url),'utf8');
  const page=readFileSync(new URL('../src/app/admin/view-as/[id]/page.tsx',import.meta.url),'utf8');
  assert.ok(source.indexOf('await requireAdministrator();')<source.indexOf('const client=admin()'));
  assert.doesNotMatch(source,/\.(?:update|insert|upsert|delete)\s*\(|signIn|impersonat|generateLink|setSession|stripe_customer_id|stripe_account_id|buyer_email|tracking_number/);
  assert.doesNotMatch(page,/<form|onClick|onSubmit|'use (?:server|client)'/);
  assert.match(page,/<button type="button" disabled/);
  assert.match(page,/Exit User View/);
});
