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
  assert.deepEqual([...candidates.values()].map(candidate=>candidate.evidence),['image-sku','image-sku','image-sku']);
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

const modelIdentity={styleCode:'IV1234-001',brand:'Jordan',model:'Air Jordan 10 Retro “Sacramento”',colorway:'Black and Dark Concord'};
const featuredImage='/photos/air-jordan-10-retro-black-and-dark-concord.jpg';
const rasters=(path)=>'<media:content url="'+path+'"/>';

test('accepts an exact model and colorway on both a single-product article and its asset',async()=>{
  for(const [publisher,host] of [['Sneaker News','sneakernews.com'],['Nice Kicks','www.nicekicks.com'],['Sneaker Bar Detroit','sneakerbardetroit.com'],['Just Fresh Kicks','justfreshkicks.com']]){
    const xml=wrap(story(host,'Air Jordan 10 Retro in Black and Dark Concord on sale',rasters(featuredImage)));
    const result=await extractDropwatchRssPhotos(xml,publisher,[modelIdentity.styleCode],[modelIdentity]);
    assert.equal(result.get(modelIdentity.styleCode)?.publisher,publisher);
    assert.equal(result.get(modelIdentity.styleCode)?.evidence,'model-colorway');
  }
});

test('does not combine fragments, override another release code, or use a roundup',async()=>{
  const host='sneakernews.com';
  const xml=wrap(
    story(host,'Air Jordan 10 Retro Black and Dark Concord',rasters('/photos/air-jordan-10-retro.jpg')+rasters('/photos/black-and-dark-concord.jpg'))
    +story(host,'Air Jordan 10 Retro Black and Dark Concord version IV1234-999',rasters(featuredImage))
    +story(host,'Weekly roundup Air Jordan 10 Retro Black and Dark Concord',rasters(featuredImage))
    +story(host,'Air Jordan 10 Retro Black and Dark Concord',rasters('/photos/air-jordan-10-retro-black-and-dark-concord-IV1234-999.jpg'))
    +story(host,'Air Jordan 10 Retro Black and Dark Concord vs others',rasters(featuredImage))
  );
  assert.equal((await extractDropwatchRssPhotos(xml,'Sneaker News',[modelIdentity.styleCode],[modelIdentity])).size,0);
});

test('does not choose between two catalog rows with indistinguishable descriptions',async()=>{
  const duplicate={...modelIdentity,styleCode:'IV1234-002'};
  const xml=wrap(story('sneakernews.com','Air Jordan 10 Retro Black and Dark Concord',rasters(featuredImage)));
  assert.equal((await extractDropwatchRssPhotos(xml,'Sneaker News',[modelIdentity.styleCode,duplicate.styleCode],[modelIdentity,duplicate])).size,0);
});

test('prefers the exact-code photo when declared after a model-colorway hit',async()=>{
  const codePhoto='/photos/IV1234-001.jpg';
  const xml=wrap(
    story('sneakernews.com','Air Jordan 10 Retro Black and Dark Concord',rasters(featuredImage))
    +story('sneakernews.com','Exact launch',rasters(codePhoto))
  );
  const result=await extractDropwatchRssPhotos(xml,'Sneaker News',[modelIdentity.styleCode],[modelIdentity]);
  assert.equal(result.get(modelIdentity.styleCode)?.imageUrl,'https://sneakernews.com'+codePhoto);
  assert.equal(result.get(modelIdentity.styleCode)?.evidence,'image-sku');
});

test('a single lead image with the SKU only in the article stays below image evidence',async()=>{
  const xml=wrap(story('sneakernews.com','New release IV1234-001',rasters('/photos/lead.jpg')));
  const result=await extractDropwatchRssPhotos(xml,'Sneaker News',['IV1234-001']);
  assert.equal(result.get('IV1234-001')?.imageUrl,'https://sneakernews.com/photos/lead.jpg');
  assert.equal(result.get('IV1234-001')?.evidence,'article-sku');
});

test('discovery stores all viable candidates but only sends exact images to the evidence-bound RPC',async ()=>{
  const {registerHooks}=await import('node:module');
  const key=Symbol.for('soldkicks.dropwatch.rss-sync-test');
  const makeUrl=module=>'data:text/javascript,'+encodeURIComponent(module);
  const imageFor=style=>'https://sneakernews.com/photos/'+style+'.jpg';
  const makeMatch=(sku,publisher,evidence)=>({imageUrl:imageFor(sku),articleUrl:'https://sneakernews.com/story/'+sku,publisher,evidence});
  const matches=[makeMatch('TEST-101','Sneaker News','image-sku'),makeMatch('TEST-102','Sneaker News','article-sku'),
    makeMatch('TEST-103','Sneaker News','model-colorway'),makeMatch('TEST-104','Nice Kicks','image-sku')];
  const rows=matches.map((_,i)=>({id:'id-'+i,brand:'Nike',brand_key:'nike',style_key:'TEST-'+(101+i),model_name:'Fixture',colorway:null}));
  const requests=[];
  const query=()=>Object.fromEntries(['select','eq','is','not','gte','lte','or','order','limit'].map(method=>[method,function(){return this;}]));
  let calls=[];
  const client={
    from(table){
      if(table==='releases')return {...query(),abortSignal:async()=>({data:rows,error:null})};
      assert.equal(table,'dropwatch_rss_photo_candidates');
      return {upsert(data,opts){requests.push({data,opts});return {abortSignal:async()=>({error:null})};}};
    },
    rpc(name,args){
      calls.push({name,args});
      // A code rollout before the SQL migration retains all candidates privately.
      return {abortSignal:async()=>({error:{code:'PGRST202'}})};
    },
  };
  globalThis[key]={getDropwatchRssPhotoCandidates:async()=>new Map(rows.map((row,i)=>[row.style_key,matches[i]]).filter(([,match])=>match)),
    licensedRssPublishers:()=>['Sneaker News'],readDropPhoto:async()=>({data:new Uint8Array(12),mime:'image/jpeg'})};
  const wire=name=>makeUrl('export const { '+name+' }=globalThis[Symbol.for("soldkicks.dropwatch.rss-sync-test")];');
  const hooks=registerHooks({resolve(specifier,ctx,next){
    if(specifier==='@/lib/server')return {shortCircuit:true,url:makeUrl('export function admin() {}')};
    if(specifier==='./dropwatch-rss-photos')return {shortCircuit:true,url:makeUrl('export const {getDropwatchRssPhotoCandidates}=globalThis[Symbol.for("soldkicks.dropwatch.rss-sync-test")];export const isDropwatchRssPhotoUrl=()=>true;')};
    if(specifier==='./dropwatch-photo-rights')return {shortCircuit:true,url:wire('licensedRssPublishers')};
    if(specifier==='./dropwatch-photo-response')return {shortCircuit:true,url:wire('readDropPhoto')};
    if(specifier==='./dropwatch-calendar')return {shortCircuit:true,url:new URL('../src/lib/dropwatch-calendar.ts',import.meta.url).href};
    return next(specifier,ctx);
  }});
  let discover;
  try{({discoverDropwatchPhotos:discover}=await import('../src/lib/dropwatch-photo-sync.ts'));}finally{hooks.deregister();}
  try{
    assert.equal(await discover(client),4);
    assert.equal(requests[0].data.length,4);
    assert.ok(requests[0].data.every(candidate=>!Object.hasOwn(candidate,'evidence')));
    assert.deepEqual(calls,[{name:'dropwatch_auto_rss_verified_photos',args:{
      selected:[{release_id:'id-0',image_url:matches[0].imageUrl,article_url:matches[0].articleUrl,publisher:'Sneaker News'}],
      permitted:['Sneaker News'],
    }}]);
    globalThis[key].readDropPhoto=async()=>null;
    matches[0].evidence='article-sku';
    calls=[];
    assert.equal(await discover(client),4);
    assert.deepEqual(calls,[]);
  }finally{delete globalThis[key];}
});
