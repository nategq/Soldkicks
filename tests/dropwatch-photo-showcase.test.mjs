import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {illustratedHomepageDrops,selectPublishedHomepageDrops} from '../src/lib/dropwatch-calendar.ts';
test('opt-in illustrated-only helper still excludes photo-less posts without changing underlying calendar facts',()=>{
 const source=[{id:'asics-placeholder',imageUrl:null,rssPhotoUrl:null},
   {id:'storage',imageUrl:'https://example.test/approved.jpg',rssPhotoUrl:null},
   {id:'feed',imageUrl:null,rssPhotoUrl:'/api/dropwatch/photo/feed'}];
 assert.deepEqual(illustratedHomepageDrops(source).map(drop=>drop.id),['storage','feed']);
 assert.equal(source.length,3);
});
test('published homepage facts retain photo-pending fallback while optional photo-only grids retain their strict behavior',()=>{
 const drop=readFileSync(new URL('../src/components/DropWatch.tsx',import.meta.url),'utf8');
 const grid=readFileSync(new URL('../src/components/DropWatchUpcomingGrid.tsx',import.meta.url),'utf8');
 assert.match(drop,/selectPublishedHomepageDrops\(published,now\)/);
 assert.doesNotMatch(drop,/selectPublishedHomepageDrops\(illustratedHomepageDrops/);
 assert.match(drop,/compact keepLaunchDay shelfLabel=/);
 assert.match(drop,/drops=\{group\.drops\} compact shelfLabel=/);
 assert.match(drop,/Photo pending/);
 assert.doesNotMatch(drop,/compact requirePhoto|compact keepLaunchDay requirePhoto/);
 const facts=selectPublishedHomepageDrops([{id:'missing',brand:'Nike',status:'confirmed',release_date:'2027-01-12',release_at:null,imageUrl:null,rssPhotoUrl:null}],new Date('2026-12-22T17:00:00Z'));
 assert.equal(facts.find(g=>g.slug==='nike').drops[0].id,'missing');
 assert.match(drop,/data-dropwatch-photo-missing/);
 assert.match(grid,/requirePhoto\?'min-w-0 \[&:has\(\[data-dropwatch-photo-missing\]\)\]:hidden'/);
});
