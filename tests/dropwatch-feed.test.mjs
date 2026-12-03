import test from 'node:test';
import assert from 'node:assert/strict';
import Parser from 'rss-parser';
import {escapeXml,formatDropWatchRelease,jsonFeed,rssFeed} from '../src/lib/dropwatch-feed-format.ts';

const id='384f62b2-d9d2-4354-bbfc-dad713456074';
const row={id,brand:'Brand & co.',model_name:'<Kicks>',colorway:'Orange & Blue',style_code_sku:'ABC-123',
  release_date:'2026-12-12',release_at:'2026-12-12T15:00:00Z',status:'confirmed',retail_price_cents:12999,
  image_path:null,featured:false,updated_at:'2026-12-03T17:00:00Z'};
const base='https://soldkicks.example.invalid';
const storage='https://example.supabase.co';

test('stable on-site links and required JSON release fields',()=>{
  const release=formatDropWatchRelease(row,storage);
  const feed=jsonFeed([release],2,true);
  const [entry]=feed.items;
  assert.equal(entry.id,'https://soldkicks.com/releases/'+id);
  assert.equal(entry.url,entry.id);
  assert.equal(entry._dropwatch.retailPriceCents,12999);
  assert.equal(entry._dropwatch.styleCode,'ABC-123');
  assert.equal(entry._dropwatch.releaseAt,'2026-12-12T15:00:00.000Z');
  assert.equal(entry._dropwatch.imageUrl,null);
  assert.equal(feed.next_url,'https://soldkicks.com/api/dropwatch/feed.json?page=3');
});

test('RSS safely serializes hostile text and accepts only approved storage paths',()=>{
  assert.equal(escapeXml('🚀<&"\u0000'),'🚀&lt;&amp;&quot;');
  const feed=rssFeed([formatDropWatchRelease({...row,image_path:id+'/'+id+'.webp'},storage)],1,false);
  assert.match(feed,/&amp; co\. &lt;Kicks&gt;/);
  assert.doesNotMatch(feed,/<Kicks>/);
  assert.match(feed,/media:content medium="image" type="image\/webp"/);
  assert.match(feed,/https:\/\/example\.supabase\.co\/storage\/v1\/object\/public\/dropwatch-images\//);
  for(const image_path of ['../photo.jpg', '//other.example/photo.png',id+'/'+id+'.svg',id+'/'+id+'.png/trailing']) {
    assert.equal(formatDropWatchRelease({...row,image_path},storage).imageUrl,null);
  }
  assert.equal(formatDropWatchRelease({...row,image_path:id+'/'+id+'.jpg'},'http://example.supabase.co').imageUrl,null);
});

test('unconfirmed launches cannot acquire a fake confirmed countdown',()=>{
  const release=formatDropWatchRelease({...row,status:'rumored',release_at:row.release_at},base);
  assert.equal(release.releaseAt,null);
  assert.equal(release.releaseDate,'2026-12-12');
  assert.match(release.caption,/Unconfirmed release/);
});

test('a standard RSS reader picks up the canonical links and harmless description',async()=>{
  const reader=new Parser();
  const feed=await reader.parseString(rssFeed([formatDropWatchRelease(row,storage)],1,false));
  assert.equal(feed.items[0].link,'https://soldkicks.com/releases/'+id);
  assert.equal(feed.items[0].title,'Brand & co. <Kicks>');
  assert.match(feed.items[0].content,/&lt;Kicks&gt;/);
  assert.doesNotMatch(feed.items[0].content,/<Kicks>/);
});
