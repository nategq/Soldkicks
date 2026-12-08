import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const packagePath=process.env.SOLDKICKS_PGLITE_TEST_MODULE;
if(!packagePath)throw Error('Set SOLDKICKS_PGLITE_TEST_MODULE to the isolated PGlite package entry; never run on a hosted database.');
const {PGlite}=await import(pathToFileURL(packagePath));
const db=new PGlite();
const a='00000000-0000-0000-0000-000000000001',b='00000000-0000-0000-0000-000000000002',u='00000000-0000-0000-0000-000000000003';
const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
const set=(owner,action,source=null,addr=null,consent=false)=>scalar('select public.soldkicks_set_storefront_contact($1,$2,$3,$4,$5)',[owner,action,source,addr,consent]);
const show=(id,active=true)=>scalar('select public.soldkicks_public_storefront_contact($1,$2)',[id,active]);
await db.exec(`
create schema auth;
create role anon; create role authenticated; create role service_role;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
create table public.marketplace_profiles(id uuid primary key,seller_verified boolean,banned boolean default false);
create function public.marketplace_account_is_banned(p_user uuid) returns boolean
language sql stable as $$select banned from public.marketplace_profiles where id=p_user$$;
create table public.soldkicks_mailboxes(user_id uuid primary key,handle text not null,suspended_at timestamptz);
create table public.soldkicks_mail_messages(user_id uuid,direction text,status text,recipient text,provider_id text);
insert into auth.users values ('${a}','personal@example.org',now()),('${b}','second@example.org',now()),('${u}','unverified@example.org',null);
insert into marketplace_profiles(id,seller_verified) values ('${a}',true),('${b}',true),('${u}',true);
insert into soldkicks_mailboxes(user_id,handle) values ('${a}','person1'),('${b}','person2');
`);
await db.exec(readFileSync(new URL('../supabase/migrations/20261207184100_storefront_contact_opt_in.sql',import.meta.url),'utf8'));
assert.equal(await show(a),null);
assert.equal(await set(a,'publish','registered','personal@example.org'),false);
assert.equal(await set(a,'publish','registered','second@example.org',true),false);
assert.equal(await set(u,'publish','registered','unverified@example.org',true),false);
assert.equal(await set(a,'publish','business','PERSONAL@example.org',true),false);
assert.equal(await set(a,'publish','business','person1@soldkicks.com',true),false);
assert.equal(await set(a,'publish','registered','personal@example.org',true),true);
assert.equal(await show(a),'personal@example.org');
assert.equal(await show(b),null);
assert.equal(await set(b,'hide'),true);
assert.equal(await show(a),'personal@example.org');
assert.equal(await set(a,'hide'),true);
assert.equal(await show(a),null);
assert.equal(await set(a,'publish','registered','personal@example.org',true),true);
await db.query('update auth.users set email=$1 where id=$2',['changed@example.org',a]);
assert.equal(await show(a),null);
assert.equal(await set(a,'publish','registered','personal@example.org',true),false);
assert.equal(await set(a,'publish','business','shop@example.org',true),true);
assert.equal(await show(a),'shop@example.org');
await db.query('update marketplace_profiles set banned=true where id=$1',[a]);
assert.equal(await show(a),null);
assert.equal(await set(a,'publish','business','equally@example.org',true),false);
assert.equal(await set(a,'remove'),true); // even a restricted seller can remove exposure
await db.query('update marketplace_profiles set banned=false where id=$1',[a]);
assert.equal(await show(a),null);
assert.equal(await set(a,'publish','soldkicks','person1@soldkicks.com',true),false);
await db.query("insert into soldkicks_mail_messages values ($1,'inbound','received','person1@soldkicks.com','msg_1')",[a]);
assert.equal(await set(b,'publish','soldkicks','person1@soldkicks.com',true),false);
assert.equal(await set(a,'publish','soldkicks','person1@soldkicks.com',true),true);
assert.equal(await show(a),'person1@soldkicks.com');
assert.equal(await show(a,false),null);
await db.query('update soldkicks_mailboxes set suspended_at=now() where user_id=$1',[a]);
assert.equal(await show(a),null);

for(const role of ['anon','authenticated']){
  for(const sig of ['soldkicks_set_storefront_contact(uuid,text,text,text,boolean)','soldkicks_public_storefront_contact(uuid,boolean)','soldkicks_eligible_storefront_mail(uuid)']){
    assert.equal(await scalar('select has_function_privilege($1,$2,$3)',[role,'public.'+sig,'EXECUTE']),false);
  }
  assert.equal(await scalar('select has_table_privilege($1,$2,$3)',[role,'public.soldkicks_storefront_contacts','SELECT']),false);
}
assert.equal(await scalar("select relrowsecurity from pg_class where oid='public.soldkicks_storefront_contacts'::regclass"),true);
await db.exec('set role service_role');
assert.equal(await show(a),null);
await db.exec('reset role');
await db.close();
console.log('Opt-in storefront contact: consent, ownership, Auth changes, ban, mail delivery and role ACLs passed in isolated PostgreSQL.');
