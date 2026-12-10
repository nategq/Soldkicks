import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';
import sharp from 'sharp';
const hooks=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.includes('smartscan')&&['./public-smartscan','./smartscan-vision-policy','./smartscan'].includes(specifier))
    return next(specifier+'.ts',context);
  return next(specifier,context);
}});
const {paidVisionConfig,paidVisionIpKey,paidVisionSessionKey,sanitizePaidVisionFrame,paidVisionGeneration,paidVisionModel,paidVisionMediaResolution}
  =await import('../src/lib/smartscan-paid-vision.ts');
const {recognize}=await import('../src/lib/smartscan-gemini.ts');
hooks.deregister();
const req=(country='US',ip='203.0.113.2',url='https://soldkicks.com/api/smartscan/public',
  origin='https://soldkicks.com')=>new Request(url,{headers:{origin,'x-vercel-ip-country':country,'x-vercel-forwarded-for':ip}});
const now=Date.parse('2026-12-09T23:00:00Z');
const env={VERCEL:'1',VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  SMARTSCAN_PAID_GEMINI:'reviewed-us-seller-pilot-v1',SMARTSCAN_PAID_GEMINI_REVIEW_UNTIL:'2026-12-31',
  SMARTSCAN_PAID_GEMINI_KEY:'dedicated-synthetic',GEMINI_API_KEY:'legacy-synthetic',SMARTSCAN_PREVIEW_GEMINI_KEY:'preview-synthetic'};
test('only dedicated production US requests with a current review and known trusted IP may enter paid path',()=>{
  assert.equal(paidVisionConfig(req(),env,now)?.key,'dedicated-synthetic');
  for(const [field,value] of [
    ['VERCEL','0'],['VERCEL_ENV','preview'],['NEXT_PUBLIC_SUPABASE_URL','https://uorfkmptxsgwdkezacyc.supabase.co'],
    ['SMARTSCAN_PAID_GEMINI',''],['SMARTSCAN_PAID_GEMINI_REVIEW_UNTIL','2026-12-01'],
    ['SMARTSCAN_PAID_GEMINI_REVIEW_UNTIL','2027-03-01'],['SMARTSCAN_PAID_GEMINI_KEY','legacy-synthetic'],
    ['SMARTSCAN_PAID_GEMINI_KEY','preview-synthetic'],['SMARTSCAN_PAID_GEMINI_KEY','']
  ]) assert.equal(paidVisionConfig(req(),{...env,[field]:value},now),null,field);
  for(const request of [req('CA'),req('US','x'),req('US','203.0.113.2','https://preview.example/'),
    req('US','203.0.113.2',undefined,'https://preview.example')])assert.equal(paidVisionConfig(request,env,now),null);
  assert.notEqual(paidVisionSessionKey('secret','first',paidVisionIpKey('secret','203.0.113.2')),
    paidVisionSessionKey('secret','second',paidVisionIpKey('secret','203.0.113.2')));
});
test('one JPEG stays at or below 768px and strips metadata; large, malformed and alternate formats fail',async()=>{
  const image=(width,height)=>sharp({create:{width,height,channels:3,background:'#48f'}});
  const jpeg=await image(500,600).withMetadata({orientation:1}).jpeg().toBuffer();
  const frame=await sanitizePaidVisionFrame(jpeg.toString('base64'));
  assert.ok(frame);
  const meta=await sharp(Buffer.from(frame,'base64')).metadata();
  assert.deepEqual([meta.width,meta.height,meta.exif,meta.orientation],[500,600,undefined,undefined]);
  const large=await image(779,100).jpeg().toBuffer();
  const png=await image(100,100).png().toBuffer();
  for(const bad of [large,png,Buffer.from('not a shoe')])assert.equal(await sanitizePaidVisionFrame(bad.toString('base64')),null);
});
test('paid Flash-Lite sends one fixed standard request with strict output and media limits, with zero retry',async()=>{
  let calls=0;
  await assert.rejects(recognize({image:{mimeType:'image/jpeg',data:'synthetic'}},'fake',{
    signal:new AbortController().signal,models:[paidVisionModel],generationCaps:paidVisionGeneration,
    mediaResolution:paidVisionMediaResolution,fetcher:async(url,init)=>{
      calls++;
      assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent');
      const b=JSON.parse(init.body);
      assert.equal(b.contents[0].parts.length,2);
      assert.equal(b.contents[0].parts[1].mediaResolution.level,'MEDIA_RESOLUTION_MEDIUM');
      assert.equal(b.generationConfig.maxOutputTokens,384);
      assert.equal(b.generationConfig.thinkingConfig.thinkingLevel,'MINIMAL');
      assert.equal(b.tools,undefined);
      return new Response(null,{status:503});
    }}),/HTTP 503/);
  assert.equal(calls,1);
});
test('catalog match, exact SKU/UPC and input abort paths precede paid offer, opt-in precedes upload, allocation precedes spend',()=>{
  const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
  const catalog=read('src/app/api/smartscan/public/route.ts');
  assert.match(catalog,/if\(code\)[\s\S]*confidence:'exact'[\s\S]*!matched&&vector&&!code\?paidVisionConfig/);
  const client=read('src/app/scan/live-lookup.ts');
  assert.match(client,/if\(result.result\?\.matches.length\|\|cameraSignal.aborted[\s\S]*const paid=signal.aborted\?undefined:result.result\?\.paidVisionToken;[\s\S]*if\(\(paid\|\|candidate.crop\)&&!crop\)return result/);
  assert.match(read('src/app/scan/vision-consent.tsx'),/if\(!approved\)return;[\s\S]*fetch\('\/api\/smartscan\/public\/vision'/);
  const route=read('src/app/api/smartscan/public/vision/route.ts');
  assert.match(route,/!==consent[\s\S]*readScanToken\(secret,token,sessionKey\)[\s\S]*sanitizePaidVisionFrame\(frame\)[\s\S]*soldkicks_smartscan_reserve_paid_vision[\s\S]*if\(reserve.data!==true\)[\s\S]*await recognize/);
});
