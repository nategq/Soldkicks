import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const read=path=>readFileSync(new URL('../'+path,import.meta.url));
const locked=JSON.parse(readFileSync(new URL('./approved-appearance.json',import.meta.url),'utf8'));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
test('approved SoldKicks logo, colors, homepage, shared drawers and camera presentation stay fixed',()=>{
 for(const [path,hash] of Object.entries(locked)){
   if(path.includes('#')||path==='src/app/page.tsx')continue;
   assert.equal(digest(read(path)),hash,path+' needs explicit visual approval before updating the baseline');
 }
});
test('the approved library placement and buyable-first homepage stay locked',()=>{
 const path='src/app/page.tsx';
 const home=read(path).toString('utf8');
 const approved=/^    \{\/\* Approved homepage Footwear Library section: start \*\/\}\n[\s\S]*?^    \{\/\* Approved homepage Footwear Library section: end \*\/\}\n/gm;
 const blocks=[...home.matchAll(approved)];
 assert.equal(blocks.length,1,'Exactly one approved homepage section');
 const [section]=blocks;
 assert.equal(digest(section[0]),locked[path+'#footwear-library'],'Preserve the approved Footwear Library section');
 const withoutCommunity=(value,first,last)=>{
   const start=value.indexOf(first);
   const end=value.indexOf(last);
   assert.ok(start>=0&&end>start,'Expected one approved Community block');
   assert.equal(value.lastIndexOf(first),start);
   assert.equal(value.lastIndexOf(last),end);
   return value.slice(0,start)+value.slice(end+last.length+1);
 };
 const communityBefore='    {/* Community-only section: start */}';
 const communityAfter='    {/* Community-only section: end */}';
 const memberOnly=home.slice(home.indexOf(communityBefore),home.indexOf(communityAfter));
 assert.ok(memberOnly.includes('communityEnabled()&&await viewer()&&<Community/>'));
 assert.equal(home.indexOf(communityAfter)+communityAfter.length+1,home.indexOf('    <LiveFeed initial='),'Member chat sits immediately above Live Now');
 const core=withoutCommunity(withoutCommunity(home,'/* Community-only import: start */','/* Community-only import: end */'),communityBefore,communityAfter);
 // Project only the reviewed Fresh feed changes back to the locked baseline.
 // Any unrelated home change still fails the original content hash.
 const unchangedHome=core
   .replace("import HomeIndependentSneakers from '@/components/HomeIndependentSneakers';\n",'')
   .replace("import {loadHomeFreshSellerPage} from '@/lib/home-fresh-server';\n",'')
   .replace('let listings:Awaited<ReturnType<typeof loadHomeFreshSellerPage>>|null=null;','let listings:HomeSneaker[]=[];')
   .replace('      loadHomeFreshSellerPage(),','      homeSneakers(client,false,homePageSize,undefined,preference),')
   .replace('    <HomeIndependentSneakers initial={listings} enabled={enabled}/>\n','')
   .replace('    <div id="dropwatch"','    <HomeSneakers initial={listings} enabled={enabled} preference={preference}/>\n    <div id="dropwatch"');
 assert.equal(digest(unchangedHome.replace(approved,'')),locked[path],'Preserve the approved homepage outside the new Fresh feed');
 assert.ok(home.lastIndexOf('<DropWatch',section.index)>=0,'Library must follow DropWatch');
 assert.ok(home.slice(section.index+section[0].length).startsWith('    <Suspense fallback={null}><DropNews/></Suspense>'),'Library must directly precede News');
 assert.match(section[0],/footwearLibraryEnabled\(\)&&/);
});

test('the approved navigation header stays fixed while nonvisual layout wiring can evolve',()=>{
 const layout=read('src/app/layout.tsx').toString('utf8');
 const match=/<header\b[\s\S]*?<\/header>/.exec(layout);
 assert.ok(match,'Missing site header');
 assert.equal(digest(match[0]),locked['src/app/layout.tsx#site-header'],'Site header needs explicit visual approval');
});
test('public policy and contact pages use the existing official support address',()=>{
 const paths=['src/app/privacy/content.tsx','src/app/contact/page.tsx','src/app/terms/content.tsx',
   'src/app/authenticity/content.tsx','src/app/buyer-protection/content.tsx','src/app/community-guidelines/content.tsx'];
 for(const path of paths){
   const content=read(path).toString('utf8');
   assert.match(content,/support@soldkicks\.com/,path);
   assert.doesNotMatch(content,/@gmail\.com/i,path);
 }
});
