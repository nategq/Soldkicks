import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {publicChatName,validDisplayName} from '../src/lib/display-name.ts';
const code=(file)=>readFileSync(new URL('../src/'+file,import.meta.url),'utf8');
test('public chat keeps chosen handles and aliases generated accounts without exposing the account identifier',()=>{
  const author='f1bc0f47-a15b-4098-8984-8a28eaed22b0';
  assert.equal(validDisplayName('BronxKicks'),true);
  for(const invalid of ['ok','bad handle','kicks_'+author.replaceAll('-',''),'name@example.com'])assert.equal(validDisplayName(invalid),false);
  assert.equal(publicChatName('BronxKicks',author),'BronxKicks');
  assert.match(publicChatName('kicks_'+author.replaceAll('-',''),author),/^Sole[A-Z0-9]{5}$/);
  assert.equal(publicChatName(null,author),publicChatName('',author));
});
test('viewer order matches mobile browsing and keeps a clearly differentiated stream chat, without changing write controls',()=>{
  const page=code('app/live/[streamId]/room.tsx');
  const chat=code('components/LiveChat.tsx');
  assert.ok(page.indexOf('<Player roomId')<page.indexOf('<LiveChat room'));
  assert.ok(page.indexOf('<LiveChat room')<page.indexOf('aria-labelledby="live-item-title"'));
  assert.match(page,/group-has-\[\[name=body\]:focus\]:max-lg:sticky/);
  assert.match(chat,/text-orange-200':'text-sky-200/);
  assert.match(chat,/'HOST':'VIEWER'/);
  assert.match(chat,/!userId\|\|!body\|\|room.status!=='live'/);
});
test('signup requests a name, but only a confirmed account on its generated handle can claim it; existing profile editing stays active',()=>{
  assert.match(code('app/login/LoginForm.tsx'),/<UsernameField signup\/>/);
  assert.match(code('app/login/LoginForm.tsx'),/requested_display_name:username/);
  const route=code('lib/signup-display-name.ts');
  assert.match(route,/email_confirmed_at\|\|!validDisplayName/);
  assert.match(route,/username!=='kicks_'\+user.id.replaceAll/);
  assert.match(route,/change_my_username/);
  assert.match(code('app/auth/email/route.ts'),/type==='signup'&&await claimSignupDisplayName[\s\S]*?\/profile\?username=taken/);
  assert.match(code('app/profile/page.tsx'),/<UsernameField initialName={profile.username}\/>/);
  assert.match(code('app/profile/username.ts'),/requireMarketplaceAccess\(user.id\)/);
});
