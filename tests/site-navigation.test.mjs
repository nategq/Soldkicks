import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('the shared shell exposes exactly five primary destinations, four utilities, and a matching mobile bottom bar',()=>{
  const navigation=read('src/components/SiteNavigation.tsx');
  const css=read('src/components/SiteNavigation.module.css');
  const main=navigation.slice(navigation.indexOf('aria-label="Primary navigation"'),navigation.indexOf('aria-label="Account and search"'));
  assert.deepEqual([...main.matchAll(/renderGroup\('([^']+)'\)/g)].map(match=>match[1]),['shop','live','sell','news']);
  assert.match(main,/aria-label="SmartScan™"/);
  assert.match(navigation,/aria-label="Search"[\s\S]*renderGroup\('bids',true\)[\s\S]*renderGroup\('notifications',true\)[\s\S]*renderGroup\('profile',true\)/);
  assert.match(css,/grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(css,/safe-area-inset-bottom/);
  assert.match(css,/smartscan-camera-view\[open\]/);
  assert.match(css,/main :is\(input,textarea,select\):focus/);
  assert.match(navigation,/event.key!=='Escape'/);
  assert.match(navigation,/trigger.current\?\.focus\(\)/);
  assert.match(navigation,/signedIn\?\[[\s\S]*Community Chat/);
});
test('the four-column footer keeps app share, support and site info dialogs',()=>{
  const footer=read('src/components/SiteFooter.tsx');
  assert.deepEqual([...footer.matchAll(/title:'([^']+)'/g)].map(match=>match[1]),['Marketplace','Sell on SoldKicks','Discover','Support & Legal']);
  assert.match(footer,/data-install-app/);
  assert.match(footer,/aria-haspopup/);
  assert.match(footer,/<Install\/><section aria-label="Social media"/);
  assert.match(footer,/mailto:support@soldkicks\.com/);
});

test('dropdown titles are noninteractive full-width SoldKicks orange strips',()=>{
  const navigation=read('src/components/SiteNavigation.tsx');
  const css=read('src/components/SiteNavigation.module.css');
  assert.match(navigation,/<p className=\{styles\.menuTitle\}>\{group\.label\}<\/p>/);
  assert.match(navigation,/<ul>\{items\.map\(item=><li key=\{item\.href\}>\{!signedIn&&item\.href===sellerSetupPath/);
  assert.match(css,/\.menuTitle\{margin:-\.45rem -\.45rem[^}]+background:#F58426;[^}]+cursor:default/);
});
