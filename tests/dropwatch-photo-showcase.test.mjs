import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {illustratedHomepageDrops} from '../src/lib/dropwatch-calendar.ts';
test('homepage showcase skips photo-less posts but does not change calendar records',()=>{
 const source=[{id:'asics-placeholder',imageUrl:null,rssPhotoUrl:null},
   {id:'storage',imageUrl:'https://example.test/approved.jpg',rssPhotoUrl:null},
   {id:'feed',imageUrl:null,rssPhotoUrl:'/api/dropwatch/photo/feed'}];
 assert.deepEqual(illustratedHomepageDrops(source).map(drop=>drop.id),['storage','feed']);
 assert.equal(source.length,3);
});
test('runtime image fallback hides only the opted-in photo showcase tile',()=>{
 const drop=readFileSync(new URL('../src/components/DropWatch.tsx',import.meta.url),'utf8');
 const grid=readFileSync(new URL('../src/components/DropWatchUpcomingGrid.tsx',import.meta.url),'utf8');
 assert.match(drop,/selectPublishedHomepageDrops\(illustratedHomepageDrops\(published\),now\)/);
 assert.match(drop,/compact keepLaunchDay requirePhoto/);
 assert.match(drop,/data-dropwatch-photo-missing/);
 assert.match(grid,/requirePhoto\?'min-w-0 \[&:has\(\[data-dropwatch-photo-missing\]\)\]:hidden'/);
});
