import test from 'node:test';
import assert from 'node:assert/strict';
import {extractDropwatchRssPhotos, isDropwatchRssPhotoUrl} from '../src/lib/dropwatch-rss-photos.ts';

const wrap = body => '<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Publisher</title>' + body + '</channel></rss>';
const story = (host, title, body) => '<item><title>' + title + '</title><link>https://' + host + '/launch-story/</link>' + body + '</item>';

test('discovers an exact SKU in media:content, enclosure, and lazy article images',async () => {
  const host = 'sneakernews.com';
  const xml = wrap(
    story(host, 'Three new pairs', '<media:content medium="image" url="https://sneakernews.com/wp-content/uploads/AJ1234-001-side.jpg"/>')
    + story(host, 'New release', '<enclosure type="image/jpeg" url="https://sneakernews.com/wp-content/uploads/BB1234-002.jpg" length="100000"/>')
    + story(host, 'Sneaker release', '<content:encoded><![CDATA[<img src="placeholder.png" data-src="/wp-content/uploads/CC1234-003.png" alt="New sneaker">]]></content:encoded>')
  );
  const candidates = await extractDropwatchRssPhotos(xml, 'Sneaker News', ['aj1234-001','BB1234-002','CC1234-003']);
  assert.deepEqual([...candidates.keys()], ['AJ1234-001','BB1234-002','CC1234-003']);
  assert.equal(candidates.get('CC1234-003')?.imageUrl, 'https://sneakernews.com/wp-content/uploads/CC1234-003.png');
  assert.equal(candidates.get('AJ1234-001')?.articleUrl, 'https://sneakernews.com/launch-story/');
});

test('rejects off-domain articles and images, logos, roundups, and SKU lookalikes',async () => {
  const host = 'sneakernews.com';
  const image = '/wp-content/uploads/AA1234-010.jpg';
  const xml = wrap(
    story('other.example', 'Shoes AA1234-010', '<media:content url="https://sneakernews.com' + image + '"/>')
    + story(host, 'Shoes AA1234-010', '<media:content url="https://other.example' + image + '"/>')
    + story(host, 'Weekly Release Dates Roundup AA1234-010', '<media:content url="https://sneakernews.com/wp-content/uploads/hero.jpg"/>')
    + story(host, 'Sneaker', '<media:content url="https://sneakernews.com/wp-content/uploads/logo-AA1234-010.jpg"/>')
    + story(host, 'Sneaker', '<media:content url="https://sneakernews.com/wp-content/uploads/AA1234-0101.jpg"/>')
  );
  const candidates = await extractDropwatchRssPhotos(xml, 'Sneaker News', ['AA1234-010']);
  assert.equal(candidates.size, 0);
});

test('proxy allow-list requires HTTPS, an exact trusted hostname, and a raster path',() => {
  assert.equal(isDropwatchRssPhotoUrl('https://media.nicekicks.com/photos/shoe.webp'), true);
  for (const url of [
    'https://sneakernews.com.evil.example/shoe.jpg',
    'https://sneakernews.com:8443/shoe.jpg',
    'http://sneakernews.com/shoe.jpg',
    'https://user:pass@sneakernews.com/shoe.jpg',
    'https://sneakernews.com/shoe.svg',
  ]) assert.equal(isDropwatchRssPhotoUrl(url), false);
});
