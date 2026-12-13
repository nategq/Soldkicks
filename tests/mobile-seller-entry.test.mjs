import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {sellerEntry,sellerInformationPath,sellerSetupPath,sellerStudioPath,sellerSetupSteps,sellerNavigationPath,sellerEntryResolverPath} from '../src/lib/seller-entry.mjs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
test('guest Sell opens public information, a signed-in buyer opens Seller Setup, and an approved seller opens Studio',()=>{
  assert.deepEqual(sellerEntry(false,false),{href:sellerInformationPath,label:'Become a Seller'});
  assert.deepEqual(sellerEntry(false,true),sellerEntry(false,false));
  assert.deepEqual(sellerEntry(true,false),{href:sellerSetupPath,label:'Become a Seller'});
  assert.deepEqual(sellerEntry(true,undefined),sellerEntry(true,false));
  assert.deepEqual(sellerEntry(true,'true'),sellerEntry(true,false));
  assert.deepEqual(sellerEntry(true,true),{href:sellerStudioPath,label:'Open Seller Studio'});
  assert.equal(sellerNavigationPath(false),sellerInformationPath);
  assert.equal(sellerNavigationPath(true),sellerEntryResolverPath);
});

test('seller links use the same role-aware entry and the mobile and desktop Sell controls are mutually exclusive',()=>{
  const profile=read('src/app/profile/page.tsx');
  const redirect=read('src/app/sell/setup/route.ts');
  const nav=read('src/components/SiteNavigation.tsx');
  const css=read('src/components/SiteNavigation.module.css');
  const setup=read('src/components/SellerSetupStatus.tsx');
  const publicPage=read('src/app/seller-guide/content.tsx');
  assert.match(redirect,/sellerDashboardAccess\(await db\(\),user.id,false\)/);
  assert.match(redirect,/Location:sellerEntry\(Boolean\(user\),role==='verified'\).href/);
  assert.match(redirect,/'Cache-Control':'private, no-store'/);
  assert.match(profile,/sellerEntry\(true,role\?\.seller_verified\)/);
  assert.match(profile,/privateSetup\?<Link href=\{liveSellerPilotEntryPath\}[^>]+min-h-11[^>]*>Complete Seller Setup/);
  assert.match(profile,/href=\{sellEntry.href\} className="button primary inline-flex min-h-11/);
  assert.match(nav,/sellerNavigationPath\(signedIn\)/);
  assert.match(nav,/href=\{sellDestination\}.*mobileSell/);
  assert.match(css,/\.destinations \.mobileSell\{display:none\}/);
  const mobile=css.slice(css.indexOf('@media(max-width:899px)'));
  assert.match(mobile,/\.destinations \.desktopSell\{display:none\}/);
  assert.match(mobile,/\.destinations \.mobileSell\{display:flex\}/);
  assert.match(mobile,/min-height:3\.6rem/);
  assert.equal(sellerSetupSteps.length,4);
  assert.match(publicPage,/href=\{sellerSetupPath\}/);
  assert.match(setup,/href="#seller-setup-steps"[^>]*>Become a Seller/);
  assert.match(setup,/privateSetup\?<Link[^>]*href=\{liveSellerPilotEntryPath\}/);
});

test('an active pending pilot can check or resume verification while verified sellers never resubmit',()=>{
  const form=read('src/app/profile/stripe-seller-pilot/seller-pilot-form.tsx');
  assert.match(form,/function fetchStatus[\s\S]*?method:'GET'[\s\S]*?credentials:'same-origin'/);
  assert.match(form,/onClick=\{\(\)=>void refreshStatus\(\)\}[\s\S]*?Check Verification Status/);
  assert.match(form,/status==='requirements_pending'\?'Finish in Stripe':'Start Seller Setup'/);
  assert.match(form,/if\(!consented\|\|submitting.current\|\|refreshing\|\|!canContinue\)return/);
  assert.match(form,/status==='not_started'\|\|\(status==='requirements_pending'&&tasks.length>0\)/);
  assert.match(form,/Stripe approved your payments and payouts/);
  assert.match(form,/addEventListener\('pageshow',onReturn\)/);
  assert.match(form,/addEventListener\('visibilitychange',onReturn\)/);
  assert.match(form,/<details[\s\S]*?How seller setup and payouts work/);
  assert.doesNotMatch(form.slice(form.indexOf('async function refreshStatus'),form.indexOf('async function start')),/POST|window.location/);
});

test('a verified ordinary buyer can find Buy Now setup without gaining an auction role',()=>{
  const profile=read('src/app/profile/page.tsx');
  assert.match(profile,/const buyNowSetup=user\.is_anonymous===false&&user\.email_confirmed_at\?ordinarySettings\(\):null/);
  assert.match(profile,/\{buyNowSetup&&<section[^>]*aria-label="Buy Now seller setup"/);
  assert.match(profile,/href="\/sell\/ordinary"[^>]*>Set up or check Buy Now seller status/);
  assert.match(profile,/Buy Now listings and checkout are not open yet/);
  assert.match(profile,/Auction setup is separate/);
  assert.match(profile,/\{seller\.seller_verified&&<section/);
});
