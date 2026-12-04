import assert from 'node:assert/strict';
import test from 'node:test';
import {moneyCents,normalizeSupplierSize,parseSupplierCSV,photoUrl,splitSupplierCSV,supplierVariants} from '../src/lib/supplier-catalog.ts';
const columns='source_id,title,category,brand,sku,size,photos,cost,retail,shipping,shipping_min_days,shipping_max_days,stock';
const example='test-42,"Sweatshirt, Color Black",streetwear,Test Co,T-42,XL,https://images.acme.com/one.png|https://images.acme.com/two.png,15.50,32,4.20,3,7,8';
test('CSV preserves variant sizes, photo arrays and USD cents',()=>{
  const [row]=parseSupplierCSV(columns+'\n'+example);
  assert.equal(row.title,'Sweatshirt, Color Black');
  assert.equal(row.size,'XL');
  assert.equal(row.cost_cents,1550);
  assert.equal(row.shipping_cents,420);
  assert.equal(row.retail_cents,3200);
  assert.equal(row.stock,8);
  assert.equal(row.photos.length,2);
  assert.deepEqual(splitSupplierCSV('a,"b""c",d\r\n1,2,3\r\n'),[['a','b"c','d'],['1','2','3']]);
});
test('no ambiguous sizing, bad photos, duplicates or negative amounts',()=>{
  assert.throws(()=>parseSupplierCSV(columns+'\n'+example+'\n'+example));
  assert.throws(()=>parseSupplierCSV(columns+'\n'+example.replace('XL','9').replace('streetwear','sneakers')));
  assert.throws(()=>parseSupplierCSV(columns+'\n'+example.replace('15.50','-1.00')));
  assert.equal(normalizeSupplierSize('eu 42.5','sneakers'),'EU 42.5');
  assert.equal(normalizeSupplierSize('US 19','sneakers'),'');
  assert.equal(moneyCents('15.555'),1556);
  assert.equal(moneyCents('1.005'),101);
  assert.equal(photoUrl('https://images.acme.com/photo.png?width=512'),true);
  for(const broken of [
    'javascript:alert(1)','http://u.acme.com/','https://user:pass@u.acme.com/',
    'https://images.acme.com/photo.png?token=credential','https://2130706433/x','https://[::1]/', 'https://local.internal/x',
  ])assert.equal(photoUrl(broken),false);
  assert.equal(supplierVariants.safeParse([]).success,false);
});
