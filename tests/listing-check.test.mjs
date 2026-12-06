import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {listingCheck} from '../src/lib/listing-check.ts';
const rules={brand:value=>value.trim().length>0,price:cents=>cents>=500&&cents<=1000000,sizeBounds:system=>({US:{min:4,max:16},EU:{min:36,max:51}}[system]),colors:['Black'],conditions:['Deadstock','Not specified'],minPhotos:1,maxPhotos:8};
const good={brand:'Nike',size:'10.5',sizeSystem:'US',color:'Black',condition:'Deadstock',price:'95.00',authentic:true,photos:[{type:'image/jpeg',size:2048}]};
const failures=input=>listingCheck(input,rules).filter(row=>!row.pass).map(row=>row.label);
test('valid fixed-price details pass the read-only checklist',()=>assert.deepEqual(failures(good),[]));
test('missing photos, unsupported photos, bad size, bad price and missing condition never pass',()=>{
 assert.deepEqual(failures({...good,photos:[]}),['Photos']);
 assert.deepEqual(failures({...good,photos:[{type:'image/svg+xml',size:50}]}),['Photos']);
 assert.deepEqual(failures({...good,size:'10.2',price:'1e2',condition:'Not specified',authentic:false}),['Size','Condition','Fixed price','Authenticity']);
});
test('the UI checks metadata only and does not send or persist user data',()=>{
 const ui=readFileSync(new URL('../src/components/ListingCheck.tsx',import.meta.url),'utf8');
 assert.match(ui,/type="button" onClick=\{run\}/);
 assert.doesNotMatch(ui,/<form/);
 assert.match(ui,/\{type:file\.type,size:file\.size\}/);
 assert.doesNotMatch(ui,/fetch\(|localStorage|sessionStorage|createClient|arrayBuffer|FileReader/);
});
