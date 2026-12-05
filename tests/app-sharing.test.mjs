import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appDevice, appInstallUrl, copyAppLink, shareAppLink} from '../src/lib/app-sharing.ts';

test('native app share uses canonical production install URL even from a Preview', async () => {
  let payload;
  const result=await shareAppLink({share: async (value)=>{payload=value;},clipboard:{writeText(){assert.fail('unexpected copy');}}});
  assert.equal(result,'shared');
  assert.equal(payload.title,'Buy, Sell & Bid on Sneakers');
  assert.equal(payload.url,'https://soldkicks.com/get-app');
  assert.match(payload.text,/Home Screen/);
});

test('dismissed share menu does not copy; unsupported sharing uses clipboard or manual copy',async()=>{
  const copied=[];
  const clipboard={writeText:async value=>{copied.push(value)}};
  assert.equal(await shareAppLink({share:async ()=>{throw new DOMException('Dismissed','AbortError')},clipboard}),'cancelled');
  assert.deepEqual(copied,[]);
  assert.equal(await shareAppLink({clipboard}),'copied');
  assert.equal(await copyAppLink({clipboard}),'copied');
  assert.deepEqual(copied,[appInstallUrl,appInstallUrl]);
  assert.equal(await shareAppLink({}),'manual');
});

test('install guidance handles iPad desktop identity, other iOS browsers, Android and desktops',()=>{
  assert.equal(appDevice('Macintosh Version/26.0 Mobile Safari/605.1.15','MacIntel',5),'apple-safari');
  assert.equal(appDevice('iPhone Version/26 CriOS/140 Safari/605','iPhone',0),'apple-other');
  assert.equal(appDevice('iPhone Instagram Mobile Safari/605','iPhone',0),'apple-other');
  assert.equal(appDevice('Linux Android Chrome/140','Linux',5),'android');
  assert.equal(appDevice('Macintosh Version/26.0 Safari/605','MacIntel',0),'other');
});

test('brand image matches link-preview dimensions and uses same-origin assets',()=>{
  const page=readFileSync(new URL('../src/app/get-app/content.tsx',import.meta.url),'utf8');
  const icon=readFileSync(new URL('../public/app-icons/soldkicks-app-share.png',import.meta.url));
  assert.deepEqual([icon.readUInt32BE(16),icon.readUInt32BE(20)],[1200,630]);
  assert.match(page,/sold-kicks-mark\.webp/);
  assert.match(page,/app-icons\/soldkicks-app-qr\.svg/);
  assert.match(page,/canonical:appInstallUrl/);
});

test('the homepage footer mounts one signature share control; the invite keeps browsing public',()=>{
  const footer=readFileSync(new URL('../src/components/Install.tsx',import.meta.url),'utf8');
  const control=readFileSync(new URL('../src/components/AppShare.tsx',import.meta.url),'utf8');
  const page=readFileSync(new URL('../src/app/get-app/content.tsx',import.meta.url),'utf8');
  assert.equal([...footer.matchAll(/<AppShare\b/g)].length,1);
  assert.match(footer,/<AppShare signature\/>/);
  assert.doesNotMatch(footer,/Share Sold Kicks|window\.location\.origin/);
  assert.match(control,/bg-\[#F58426\]/);
  assert.match(control,/<svg aria-hidden="true"/);
  assert.match(control,/onClick=\{share\}/);
  assert.match(page,/<Link href="\/marketplace"[^>]*>Browse SoldKicks<\/Link>/);
  assert.match(page,/No account or installation is needed to browse/);
});
