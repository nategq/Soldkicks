import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {legacyGeminiKey,legacySmartScanEnabled} from '../src/lib/smartscan-legacy-policy.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('legacy SmartScan gate is closed by default, even with a key present',()=>{
  assert.equal(legacySmartScanEnabled({}),false);
  assert.equal(legacySmartScanEnabled({GEMINI_API_KEY:'test-key'}),false);
  assert.equal(legacyGeminiKey({GEMINI_API_KEY:'test-key'}),null);
  for(const value of ['','on','true','ENABLED',' enabled','enabled '])
    assert.equal(legacySmartScanEnabled({SMARTSCAN_LEGACY_GEMINI:value}),false,value);
  assert.equal(legacySmartScanEnabled({SMARTSCAN_LEGACY_GEMINI:'enabled'}),true);
  assert.equal(legacyGeminiKey({SMARTSCAN_LEGACY_GEMINI:'enabled',GEMINI_API_KEY:' test-key '}),'test-key');
  assert.equal(legacyGeminiKey({SMARTSCAN_LEGACY_GEMINI:'enabled'}),null);
});

test('legacy route returns 503 before auth or any spend when the gate is closed',()=>{
  const route=read('src/app/api/smartscan/route.ts');
  const gate=route.indexOf('if(!legacySmartScanEnabled())');
  assert.ok(gate>=0);
  assert.match(route,/Legacy SmartScan is disabled[^']*',503\)/);
  assert.ok(gate<route.indexOf('await account()'),'gate must run before account lookup');
  assert.ok(gate<route.indexOf('recognize('),'gate must run before recognition');
  assert.doesNotMatch(route,/process\.env\.GEMINI_API_KEY/);
  assert.match(route,/const key=legacyGeminiKey\(\)/);
});

test('no other route reads GEMINI_API_KEY directly',()=>{
  const root=new URL('../src/',import.meta.url).pathname;
  const readers=[];
  const walk=dir=>{
    for(const entry of readdirSync(dir,{withFileTypes:true})){
      const path=join(dir,entry.name);
      if(entry.isDirectory())walk(path);
      else if(/\.(ts|tsx|mjs)$/.test(entry.name)&&readFileSync(path,'utf8').includes('GEMINI_API_KEY'))
        readers.push(path.slice(root.length));
    }
  };
  walk(root);
  // smartscan-paid-vision.ts only compares keys to enforce a distinct
  // dedicated paid-pilot key; it never spends against GEMINI_API_KEY.
  assert.deepEqual(readers.sort(),['lib/smartscan-legacy-policy.mjs','lib/smartscan-paid-vision.ts']);
});

test('legacy recognition is capped at one fallback and never retries quota',()=>{
  const gemini=read('src/lib/smartscan-gemini.ts');
  assert.doesNotMatch(gemini,/models\?pageSize|model discovery|discovered/);
  assert.match(gemini,/else if\(response\.status!==429\)/);
  assert.equal((gemini.match(/await generate\(/g)??[]).length,3,'initial + guest fallback + one legacy fallback');
});
