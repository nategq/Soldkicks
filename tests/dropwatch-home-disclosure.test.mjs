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
  assert.match(board,/selectActiveDropWatch\(groupPublishedHomepageDrops/);
  assert.match(board,/!activeIds\.has\(drop\.id\)&&!homepageReleaseHasLaunched/);
  assert.match(board,/aria-label="Active upcoming releases"/);
  assert.match(board,/aria-label="Recent Releases"/);
  assert.match(board,/\.filter\(drop=>!activeIds\.has\(drop\.id\)\)/);
  assert.match(board,/active\.map\(activeDropWatchExpiry\)/);
  assert.match(board,/nextLaunchAt=\{nextLaunchAt\}/);
  assert.doesNotMatch(board,/syncSneakerDb|syncStockX|fetchRapidApiPage/);
  const refresh=source('src/components/DropWatchCalendarRefresh.tsx');
  assert.match(refresh,/now>=nextLaunchAt&&refreshedLaunch\.current!==nextLaunchAt/);
  assert.match(refresh,/router\.refresh\(\)/);
});

test('public all-brands calendar queries its full selected month without the 60-day provider cutoff',()=>{
  const calendar=source('src/components/DropWatchCalendar.tsx');
  const listing=source('src/lib/dropwatch-public.ts');
  assert.match(calendar,/listForwardCalendar\(\{brand,year,month,offset/);
  const query=listing.slice(listing.indexOf('export async function listForwardCalendar('),listing.indexOf('function forwardPhotoPredicate'));
  assert.match(query,/calendarDateRange\(year,month\)/);
  assert.match(query,/\.lt\('release_date',end\)\.or\(forwardPhotoPredicate\(fields\)\)/);
  assert.doesNotMatch(query,/dropwatchUpcomingWindow|syncStockX|syncSneakerDb/);
});

test('default calendar keeps cleared late launches in a separate grace row and does not change archive pagination',()=>{
  const calendar=source('src/components/DropWatchCalendar.tsx');
  const listing=source('src/lib/dropwatch-public.ts');
  assert.match(calendar,/showRecent=!brand&&Object.keys\(params\).length===0/);
  assert.match(calendar,/listPublicDrops\(\{past:true,now,limit\}\)/);
  assert.match(calendar,/if\(recentIds\.has\(drop\.id\)\)continue/);
  assert.match(calendar,/calendar-recent-heading">Just Released/);
  const months=listing.slice(listing.indexOf('export async function listForwardCalendarMonths'));
  assert.match(months,/\.gte\('release_date',firstAllowed\)\.or\(forwardPhotoPredicate\(fields\)\)/);
  assert.match(months,/\.range\(offset,offset\+pageSize-1\)/);
  assert.doesNotMatch(months,/\.lt\('release_date',/);
});

test('month archive is explicit, cache-only, and never replaces the default grace row',()=>{
  const calendar=source('src/components/DropWatchCalendar.tsx');
  assert.match(calendar,/listForwardCalendarMonths\(brand,now,true\)/);
  assert.match(calendar,/includeRecentArchive:explicitPeriod/);
  assert.match(calendar,/rows\.map\(withArchiveLabel\)/);
  assert.match(calendar,/showRecent=!brand&&Object.keys\(params\).length===0/);
  assert.match(calendar,/previous three calendar months/);
  const listing=source('src/lib/dropwatch-public.ts');
  const scoped=listing.slice(listing.indexOf('export async function listForwardCalendar('));
  assert.match(scoped,/firstAllowed=includeRecentArchive\?dropwatchRecentArchiveStart\(now\):today/);
  assert.match(scoped,/release_at.gt\.'\+now\.toISOString\(\)/);
  assert.match(scoped,/includeRecentArchive\?',status.eq.confirmed'/);
  assert.doesNotMatch(scoped,/fetchRapid|syncStockX|syncSneakerDb|\.insert\(|\.upsert\(/);
});


test('homepage offers buyable pairs first and compact, capped release shelves with full calendar links',()=>{
  const page=source('src/app/page.tsx');
  const home=source('src/components/DropWatch.tsx');
  const shelf=source('src/components/DropWatchShelf.module.css');
  const grid=source('src/components/DropWatchUpcomingGrid.tsx');
  assert.ok(page.indexOf('<HomeSneakers initial={official}')<page.indexOf('<DropWatch/>'));
  assert.ok(page.indexOf('<HomeIndependentSneakers initial={listings}')<page.indexOf('<DropWatch/>'));
  assert.match(home,/homepageShelfCapacity=8/);
  assert.match(home,/group\.drops\.slice\(0,homepageShelfCapacity\)/);
  assert.match(home,/\.filter\(group=>group\.drops\.length>0\)\.map\(/);
  assert.match(home,/href="\/releases">View Full Calendar/);
  assert.match(home,/href=\{group\.slug\?'\/releases\/'\+group\.slug:'\/releases'\}>View All/);
  assert.match(home,/square\?'aspect-square'/);
  assert.match(home,/shelfLabel=\{shelfLabel\}/);
  assert.match(grid,/tabIndex=\{shelfLabel\?0:undefined\}/);
  assert.match(shelf,/grid-auto-flow:\s*column/);
  assert.match(shelf,/grid-auto-columns:\s*42%/);
  assert.match(shelf,/overflow-x:\s*auto/);
});
