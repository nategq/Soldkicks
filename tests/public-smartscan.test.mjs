import test from 'node:test';
import assert from 'node:assert/strict';
import {issueScanToken,readScanToken,scanClientKey,normalizeScanVector,scanMatchQuery,safeReferencePath,boundedScanBody} from '../src/lib/public-smartscan.ts';
const secret='a-private-test-key';
const client=scanClientKey(secret,'127.0.0.1');
test('scan proof binds server-chosen exactness and item to the client and expires',()=>{
  const token=issueScanToken(secret,client,'reference',true,1000);
  assert.equal(readScanToken(secret,token,client,1100)?.catalogId,'reference');
  assert.equal(readScanToken(secret,token,client,1100)?.exact,true);
  assert.equal(readScanToken(secret,token,client,1000000),null);
  assert.equal(readScanToken(secret,token,'other',1100),null);
  assert.equal(readScanToken(secret,token+'x',client,1100),null);
});
test('guest lookup accepts only bounded visual features and trusted local reference paths',async()=>{
  const vector=normalizeScanVector(Array(512).fill(1));
  assert.ok(Math.abs(Math.hypot(...vector)-1)<0.000001);
  assert.equal(normalizeScanVector(Array(512).fill(0)),null);
  assert.equal(normalizeScanVector(Array(512).fill(Infinity)),null);
  assert.equal(scanMatchQuery(' % Jordan_11 '),'Jordan 11');
  assert.equal(safeReferencePath('catalog/a-1.webp'),true);
  for(const path of ['catalog/../a.webp','https://example.test/a.webp','guest/other.webp','catalog/a.svg']){
    assert.equal(safeReferencePath(path),false);
  }
  assert.equal(await boundedScanBody(new Request('https://example.test',{method:'POST',body:'abcd'}),3),null);
});
