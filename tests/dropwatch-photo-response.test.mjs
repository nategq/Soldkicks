import test from 'node:test';
import assert from 'node:assert/strict';
import {detectDropPhoto,readDropPhoto} from '../src/lib/dropwatch-photo-response.ts';

test('detects supported raster types, never SVG or HTML',()=>{
  assert.equal(detectDropPhoto(new Uint8Array([0xff,0xd8,0xff,0,0,0,0,0,0,0,0,0])),'image/jpeg');
  assert.equal(detectDropPhoto(new Uint8Array([137,80,78,71,13,10,26,10,0,0,0,0])),'image/png');
  assert.equal(detectDropPhoto(new TextEncoder().encode('RIFF0000WEBP')),'image/webp');
  assert.equal(detectDropPhoto(new TextEncoder().encode('<svg onload="bad()"/>')),null);
  assert.equal(detectDropPhoto(new Uint8Array([137,80,78,71])),null);
});

test('rejects a mislabeled upstream response and caps streamed bytes',async t=>{
  let upstream=new Response('<!doctype html>',{headers:{'Content-Type':'image/jpeg'}});
  const fetchMock=t.mock.method(globalThis,'fetch',async()=>upstream);
  assert.equal(await readDropPhoto('https://sneakernews.com/test.jpg'),null);
  assert.equal(fetchMock.mock.calls[0].arguments[1].redirect,'error');
  upstream=new Response(new Uint8Array(4*1024*1024+1),{headers:{'Content-Type':'image/png'}});
  assert.equal(await readDropPhoto('https://sneakernews.com/test.png'),null);
});

test('passes supported raster bytes with the validated MIME',async t=>{
  const jpeg=new Uint8Array([0xff,0xd8,0xff,0,0,0,0,0,0,0,0,0]);
  t.mock.method(globalThis,'fetch',async()=>new Response(jpeg,{headers:{'Content-Type':'image/jpeg'}}));
  assert.deepEqual(await readDropPhoto('https://sneakernews.com/test.jpg'),{data:jpeg,mime:'image/jpeg'});
});
