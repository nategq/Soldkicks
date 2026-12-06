import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('home links directly to the existing DropWatch section without touching SmartScan navigation',()=>{
  const home=source('src/app/page.tsx');
  assert.match(home,/<a href="#dropwatch"[^>]*>New Releases · DropWatch™<\/a>/);
  assert.match(home,/<Link href="\/scan"[^>]*>SoldKicks SmartScan™ \(Free\)<\/Link>/);
  assert.ok(home.indexOf('<DropWatch/>')<home.indexOf('<DropNews/>'));
  assert.match(home,/<div id="dropwatch" className="scroll-mt-32"/);
  assert.match(source('src/components/DropWatch.tsx'),/<section aria-labelledby="dropwatch-heading"/);
});

test('DropWatch uses a keyboard-operable disclosure, reopens in place and returns focus on close',()=>{
  const panel=source('src/components/DropWatchDisclosure.tsx');
  assert.match(panel,/<details ref=\{panel\} open/);
  assert.match(panel,/<summary ref=\{toggle\}/);
  assert.match(panel,/summary\.focus\(\{preventScroll:true\}\)/);
  assert.match(panel,/disclosure\.open=false/);
  assert.match(panel,/top<96\|\|bottom>window\.innerHeight/);
  assert.match(panel,/onClick=\{close\}[^>]*>Close DropWatch/);
  assert.match(source('src/components/DropWatchUpcomingGrid.tsx'),/grid-cols-2[^"]*xl:grid-cols-6/);
});

test('homepage loads every published release page and includes recent release candidates',()=>{
  const publicFeed=source('src/lib/dropwatch-public.ts');
  assert.match(publicFeed,/\.eq\('published',true\)/);
  assert.match(publicFeed,/includeRecentReleases\?'release_date\.gte\.'/);
  assert.match(publicFeed,/listPublicDrops\(\{includeRecentReleases:true,offset,limit:pageSize,now\}\)/);
  const section=source('src/components/DropWatch.tsx');
  assert.match(section,/listHomepageDrops\(now\)/);
  assert.match(section,/compact keepLaunchDay/);
  assert.match(section,/Released today/);
  assert.doesNotMatch(section,/selectMonthlyHomepageDrops/);
});

test('release pages keep separate guest email consent and account follows',()=>{
  const release=source('src/app/releases/[id]/page.tsx');
  assert.match(release,/<DropWatchEmailFollow releaseId=\{drop.id\}/);
  for(const kind of ['release','brand','site']) assert.ok(release.includes('<DropWatchFollow kind="'+kind+'"'));
  const signup=source('src/app/api/dropwatch/email-follow/route.ts');
  assert.match(signup,/consent:z\.literal\(true\)/);
  assert.match(signup,/emailLink\('confirm',id\)/);
  assert.match(source('src/app/api/dropwatch/email-link/route.ts'),/validEmailLink/);
});

test('homepage rotates the photo-cleared cache and never duplicates active and recently released cards',()=>{
  const board=source('src/components/DropWatch.tsx');
  assert.match(board,/selectActiveDropWatch\(groups.flatMap\(group=>group.drops\),now\)/);
  assert.match(board,/!activeIds\.has\(drop\.id\)&&!homepageReleaseHasLaunched/);
  assert.match(board,/aria-label="Active upcoming releases"/);
  assert.match(board,/aria-label="Recent Releases"/);
  assert.match(board,/nextLaunchAt=\{nextLaunchAt\}/);
  assert.doesNotMatch(board,/syncSneakerDb|syncStockX|fetchRapidApiPage/);
  const refresh=source('src/components/DropWatchCalendarRefresh.tsx');
  assert.match(refresh,/now>=nextLaunchAt&&refreshedLaunch\.current!==nextLaunchAt/);
  assert.match(refresh,/router\.refresh\(\)/);
});
