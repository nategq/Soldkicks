import assert from 'node:assert/strict';
import test from 'node:test';
import {addBagEntry,groupBag,readBag} from '../src/lib/shopping-bag.ts';

const a='a0000000-0000-4000-8000-000000000001';
const b='b0000000-0000-4000-8000-000000000002';
const c='c0000000-0000-4000-8000-000000000003';
const d='d0000000-0000-4000-8000-000000000004';
const row=(listingId,quantity=1)=>({listingId,quantity});
test('bag restores only valid distinct listing IDs and integer quantities, without pricing or customer info',()=>{
  assert.deepEqual(readBag(JSON.stringify([{...row(a.toUpperCase(),2),unitPriceCents:1,email:'ignored'},row(a,8),row(b,300),row(c,1.5),row('bad',1)])),[row(a,2),row(b,300)]);
  assert.deepEqual(readBag('no json'),[]);
});
test('available quantity caps repeat additions and no item can be added beyond known stock',()=>{
  assert.deepEqual(addBagEntry([row(a)],a,1,2),[row(a,2)]);
  assert.equal(addBagEntry([row(a,2)],a,1,2),null);
  assert.equal(addBagEntry([],b,1,0),null);
  assert.deepEqual(addBagEntry([],b,30,32),[row(b,30)]);
});
test('Official Drops remain separate from an independent seller even when the seller ID is identical',()=>{
  const official={id:a,official:true,sellerId:b,sellerName:'Official'};
  const peer={id:c,official:false,sellerId:b,sellerName:'Peer'};
  const {groups,missing}=groupBag([row(a),row(c),row(d)],[official,peer]);
  assert.equal(groups.length,2);
  assert.equal(groups[0].key,'official');
  assert.equal(groups[1].key,b);
  assert.deepEqual(missing,[row(d)]);
});
test('the public add controls save locally and bag entries return to the existing listing with no payment actions',async()=>{
  const {readFile}=await import('node:fs/promises');
  const code=path=>readFile(new URL('../'+path,import.meta.url),'utf8');
  const [card,picker,nav,add,bag,route]=await Promise.all([
    'src/components/ListingCard.tsx','src/components/ListingSizePicker.tsx','src/components/SiteNavigation.tsx',
    'src/components/AddToShoppingBag.tsx','src/app/cart/shopping-bag.tsx','src/app/api/cart/items/route.ts',
  ].map(code));
  assert.match(card,/<AddToShoppingBag listingId={item\.id}/);
  assert.match(picker,/<AddToShoppingBag listingId={option\.listing_id}/);
  assert.match(nav,/label:'Shopping Bag',href:'\/cart'/);
  assert.match(add,/saveBag\(next\)/);
  assert.match(bag,/\/marketplace\?listing=/);
  assert.match(route,/export async function GET/);
  assert.match(route,/eq\('status','active'\)\.is\('moderated_at',null\)/);
  assert.match(route,/\.in\('listing_id',officialIds\)\.eq\('enabled',true\)\.is\('supplier_id',null\)/);
  assert.doesNotMatch(add+bag+route,/\b(POST|PUT|PATCH|DELETE)\b|\/api\/checkout|checkoutRoute|intent\.create|\.rpc\(|\.update\(|\.insert\(/);
});
test('real bag-store logic survives a new client and notifies current and other tabs through browser events',async()=>{
  const {readFile}=await import('node:fs/promises');
  const {runInNewContext}=await import('node:vm');
  const ts=(await import('typescript')).default;
  const bagExports=await import('../src/lib/shopping-bag.ts');
  const source=await readFile(new URL('../src/app/cart/bag-store.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const shared=new Map();
  function open(){
    const window=new EventTarget();
    window.localStorage={getItem:key=>shared.get(key)??null,setItem:(key,value)=>shared.set(key,value)};
    const exports={};
    const require=name=>name==='react'?{useSyncExternalStore:(subscribe,get)=>({subscribe,get})}:bagExports;
    runInNewContext(compiled,{exports,window,Event,require});
    return {window,...exports};
  }
  const first=open(), second=open();
  let same=0,cross=0;
  const stopFirst=first.useBag().subscribe(()=>same++);
  const stopSecond=second.useBag().subscribe(()=>cross++);
  assert.equal(first.saveBag([row(a,2)]),true);
  assert.equal(same,1);
  second.window.dispatchEvent(new Event('storage'));
  assert.equal(cross,1);
  assert.deepEqual(open().getBag(),[row(a,2)]);
  assert.equal(second.saveBag([]),true);
  first.window.dispatchEvent(new Event('storage'));
  assert.equal(first.getBag().length,0);
  stopFirst();stopSecond();
});
