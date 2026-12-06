import test from 'node:test';
import assert from 'node:assert/strict';
import {illustratedHomepageDrops,recentHomepagePhotoReplacements,selectPublishedHomepageDrops} from '../src/lib/dropwatch-calendar.ts';
const now=new Date('2026-12-06T12:00:00Z');
const drop=(id,brand,date,photo=true,status='confirmed')=>({id,brand,release_date:date,release_at:null,imageUrl:photo?'/real.jpg':null,rssPhotoUrl:null,status});
const pick=rows=>recentHomepagePhotoReplacements(rows,now,selectPublishedHomepageDrops(illustratedHomepageDrops(rows),now)).map(row=>row.id);
const nike=Array.from({length:4},(_,i)=>drop('nike-upcoming-'+i,'Nike','2026-12-10'));
test('an unfilled recent card gets a separate illustrated recent replacement, not a reused card',()=>{
  const rows=[...nike,drop('empty','Adidas','2026-12-03',false),drop('older','Nike','2026-12-02'),drop('newest','Nike','2026-12-05'),
    drop('featured','Jordan','2026-12-04'),drop('too-old','Nike','2026-11-29'),drop('rumored','Nike','2026-12-05',true,'rumored')];
  assert.deepEqual(pick(rows),['newest']);
});
test('no added row when the original brand already fills the slot or the photo-less post is upcoming',()=>{
  const alreadyFilled=Array.from({length:4},(_,i)=>drop('adidas-'+i,'Adidas','2026-12-03'));
  assert.deepEqual(pick([...nike,...alreadyFilled,drop('empty','Adidas','2026-12-05',false),drop('spare','Nike','2026-12-05')]),[]);
  assert.deepEqual(pick([...nike,drop('empty-upcoming','Adidas','2026-12-08',false),drop('spare','Nike','2026-12-05')]),[]);
});
