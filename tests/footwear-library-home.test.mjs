import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('homepage library starts collapsed and fetches dynamic brands only on first expansion',()=>{
  const home=read('src/app/page.tsx');
  const panel=read('src/components/HomeFootwearLibrary.tsx');
  assert.match(home,/footwearLibraryEnabled\(\)&&<HomeLibraryShortcut\/>/);
  assert.match(home,/<DropWatch\/>[\s\S]*<HomeFootwearLibrary\/>[\s\S]*<DropNews\/>/);
  assert.match(panel,/\[expanded,setExpanded\]=useState\(false\)/);
  assert.match(panel,/if\(!expanded\|\|brands!==null\)return/);
  assert.match(panel,/aria-controls="home-library-search"/);
  assert.match(panel,/inert=\{!expanded\}/);
  assert.match(panel,/Explore Full Footwear Library/);
  assert.match(panel,/window\.history\.replaceState/);
});

test('inline endpoint uses identical public gating and verified read models, not private offers',()=>{
  const route=read('src/app/api/footwear-library/home/route.ts');
  assert.match(route,/if\(!footwearLibraryEnabled\(\)\)return/);
  assert.match(route,/readFootwearLibraryBrands\(\)/);
  assert.match(route,/searchFootwearLibrary\(filters,4\)/);
  assert.match(route,/available_quantity/);
  assert.doesNotMatch(route,/viewer\(|seller_id|account_id|SUPABASE_SERVICE_ROLE_KEY/);
});
