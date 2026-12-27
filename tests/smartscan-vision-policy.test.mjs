import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {guestVisionEnabled,validVisionFrame,visionMaxBytes,visionModels} from '../src/lib/smartscan-vision-policy.ts';

test('optional AI fails closed outside the explicit credentialed US Preview',()=>{
  const saved={...process.env};
  const req=country=>new Request('https://example.test',{headers:country?{'x-vercel-ip-country':country}:undefined});
  try{
    process.env.SMARTSCAN_VISION_US_ADULT_PILOT='verified-free';
    process.env.SMARTSCAN_PREVIEW_GEMINI_KEY='synthetic-key';
    process.env.VERCEL_ENV='production';
    assert.equal(guestVisionEnabled(req('US')),false);
    process.env.VERCEL_ENV='preview';
    process.env.NEXT_PUBLIC_SUPABASE_URL='https://aloahvgxogdhyflipppr.supabase.co';
    assert.equal(guestVisionEnabled(req('US')),false);
    process.env.NEXT_PUBLIC_SUPABASE_URL='https://uorfkmptxsgwdkezacyc.supabase.co';
    assert.equal(guestVisionEnabled(req('US')),true);
    assert.equal(guestVisionEnabled(req('GB')),false);
    assert.equal(guestVisionEnabled(req()),false);
    delete process.env.SMARTSCAN_PREVIEW_GEMINI_KEY;
    process.env.GEMINI_API_KEY='seller-key';
    assert.equal(guestVisionEnabled(req('US')),false);
  }finally{
    for(const name of ['VERCEL_ENV','SMARTSCAN_VISION_US_ADULT_PILOT','SMARTSCAN_PREVIEW_GEMINI_KEY','GEMINI_API_KEY','NEXT_PUBLIC_SUPABASE_URL']){
      if(saved[name]===undefined)delete process.env[name];else process.env[name]=saved[name];
    }
  }
});
test('rejects malformed and oversized frames, and keeps the provider retry set bounded',()=>{
  const sample=Buffer.concat([Buffer.from([255,216,255]),Buffer.alloc(128),Buffer.from([255,217])]);
  assert.equal(validVisionFrame(sample.toString('base64')),true);
  assert.equal(validVisionFrame('aGVsbG8='),false);
  assert.equal(validVisionFrame(Buffer.concat([sample,Buffer.alloc(visionMaxBytes)]).toString('base64')),false);
  assert.equal(validVisionFrame(sample.toString('base64')+'='),false);
  assert.ok(visionModels.length<=3);
});
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('no frame request before consent, unverified provider results carry no SKU, MSRP or catalog proof',()=>{
  const client=read('src/app/scan/vision-consent.tsx');
  const route=read('src/app/api/smartscan/public/vision/route.ts');
  assert.match(client,/if\(!approved\)return;[\s\S]*fetch\('\/api\/smartscan\/public\/vision'/);
  assert.match(client,/used.current=true/);
  assert.match(route,/z.literal\('us-adult-shoe-only-v1'\)/);
  assert.match(route,/readScanToken[\s\S]*smartscan_vision_cached_result[\s\S]*public_smartscan_vision_admit[\s\S]*await recognize/);
  assert.match(route,/styleCode:null,retailPrice:null,description:null,source:'gemini'/);
  assert.match(route,/issueScanToken\(secret,key,row.id,false\)/);
  assert.doesNotMatch(route,/\.insert\(|\.upsert\(|console\./);
});

test('printed style-code separator variants can find the canonical catalog code',async()=>{
  const {scanStyleAliases}=await import('../src/lib/smartscan.ts');
  assert.deepEqual(scanStyleAliases('398846_01').slice(0,2),['398846_01','398846-01']);
  assert.deepEqual(scanStyleAliases('DD1391-100'),
    ['DD1391-100','DD1391_100','DD1391 100','DD1391.100','DD1391/100','DD1391100']);
  assert.ok(scanStyleAliases('dd1391.100').includes('dd1391-100'));
});

test('provider retries a single availability error and stops at a 429',async()=>{
  const {registerHooks}=await import('node:module');
  const resolver=registerHooks({resolve(specifier,context,next){
    return next(specifier==='./smartscan'&&context.parentURL?.endsWith('/smartscan-gemini.ts')?'./smartscan.ts':specifier,context);
  }});
  try{
    const {recognize}=await import('../src/lib/smartscan-gemini.ts');
    const calls=[];
    const image={mimeType:'image/jpeg',data:'synthetic-only'};
    const success={candidates:[{content:{parts:[{text:JSON.stringify({
      brand:'Nike',model:'Test runner',colorway:null,styleCode:null,retailPrice:null,description:null,
    })}]}}]};
    const result=await recognize({image},'fake-key',{signal:new AbortController().signal,models:visionModels,
      fetcher:async(url,init)=>{
        assert.equal(init.headers['x-goog-api-key'],'fake-key');
        assert.match(init.body,/synthetic-only/);
        calls.push(url);
        return calls.length===1?new Response(null,{status:503}):Response.json(success);
      }});
    assert.equal(result.model,'Test runner');
    assert.equal(calls.length,2);
    assert.match(calls[0],new RegExp(visionModels[0]));
    assert.match(calls[1],new RegExp(visionModels[1]));
    let throttled=0;
    await assert.rejects(recognize({image},'fake-key',{signal:new AbortController().signal,models:visionModels,fetcher:async()=>{
      throttled++;return new Response(null,{status:429});
    }}),/HTTP 429/);
    assert.equal(throttled,1);
  }finally{resolver.deregister();}
});

test('Preview appearance accepts clear held-out side views but rejects close or low scores',async()=>{
  const {selectVisualCatalogMatch,visualSearchFloor}=await import('../src/lib/smartscan-visual-policy.ts');
  const rows=(a,b)=>[ {catalog_id:'candidate',similarity:a},{catalog_id:'other',similarity:b} ];
  assert.equal(visualSearchFloor,0.85);
  assert.equal(selectVisualCatalogMatch(rows(.8925,.7290),true),'candidate');
  assert.equal(selectVisualCatalogMatch(rows(.8826,.8068),true),'candidate');
  assert.equal(selectVisualCatalogMatch(rows(.9083,.8565),true),'candidate');
  assert.equal(selectVisualCatalogMatch(rows(.9083,.878),true),null);
  assert.equal(selectVisualCatalogMatch(rows(.845,.835),true),null);
  assert.equal(selectVisualCatalogMatch(rows(.8925,.829),false),'candidate');
  assert.equal(selectVisualCatalogMatch(rows(.8925,.85),false),null,'new lower band requires a clearer lead');
  assert.equal(selectVisualCatalogMatch(rows(.889,.80),false),null);
  assert.equal(selectVisualCatalogMatch(rows(.909,.867),false),'candidate','original .90 and .04 path holds');
});

test('the retry cache holds only bounded per-session catalog IDs, not footage',()=>{
  const migration=read('supabase/sandbox-migrations/20261205120500_smartscan_vision_result_cache.sql');
  assert.match(migration,/session_id uuid primary key references public.public_smartscan_vision_permits/);
  assert.match(migration,/p.client_key=p_client and p.frame_key=p_frame/);
  assert.match(migration,/interval '24 hours'/);
  assert.match(migration,/from public,anon,authenticated,service_role/);
  assert.doesNotMatch(migration,/bytea|truncate|delete from/i);
});
