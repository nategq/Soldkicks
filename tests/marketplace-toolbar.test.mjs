import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('shop puts secondary filters behind one accessible toggle and keeps sneaker cards and search',()=>{
 const grid=read('src/components/MarketplaceGrid.tsx');
 const page=read('src/app/marketplace/page.tsx');
 const css=read('src/components/MarketplaceControls.module.css');
 assert.ok(page.indexOf('{showListings&&<MarketplaceGrid')<page.indexOf('{showLive&&<div'),'All tab leads with listings');
 assert.match(page,/aria-label="Marketplace view" className=\{controls\.tabs\}/);
 assert.match(grid,/\[filterOpen,setFilterOpen\]=useState\(false\)/);
 assert.match(grid,/aria-expanded=\{filterOpen\} aria-controls=\{filterId\}/);
 const options=grid.slice(grid.indexOf('hidden={!filterOpen}'),grid.indexOf('{showError'));
 for(const text of ['Product category','Footwear sizing category','Listing type']) assert.ok(options.includes(text));
 assert.match(grid,/<form action="\/marketplace" className=\{controls\.search\}>/);
 assert.match(grid,/<ProductPreviewCard/);
 assert.match(grid,/<AdminRemoveListing/);
 assert.match(css,/\.filterPanel\[hidden\]\{display:none\}/);
});
