import test from 'node:test';
import assert from 'node:assert/strict';
import {dropshipInput,supplierOrderId} from '../src/lib/dropship-input.ts';

const supply={
  supplier_name:'Example Supplier',supplier_url:'https://supplier.example/shoe',supplier_sku:'SKU-42',
  supplier_cost_cents:9500,shipping_min_days:2,shipping_max_days:7,
};

test('accepts exact cents, a secure supplier reference or no link, and a bounded time to ship',()=>{
  assert.deepEqual(dropshipInput.parse(supply),supply);
  assert.equal(dropshipInput.parse({...supply,supplier_url:''}).supplier_url,null);
  assert.equal(dropshipInput.parse({...supply,supplier_cost_cents:0,shipping_max_days:2}).supplier_cost_cents,0);
});

test('rejects invalid time ranges, costs, and unsafe supplier links',()=>{
  for(const fields of [
    {shipping_max_days:1},{shipping_max_days:31},{shipping_min_days:0},{supplier_cost_cents:-1},
    {supplier_cost_cents:99.5},{supplier_url:'http://supplier.example/shoe'},{supplier_url:'javascript:alert(1)'},
    {supplier_url:'https://user:secret@supplier.example/shoe'},{supplier_name:'Example\nSupplier'},
  ])assert.equal(dropshipInput.safeParse({...supply,...fields}).success,false);
});

test('supplier order ID is required, bounded and free of controls',()=>{
  assert.equal(supplierOrderId.parse(' SUP-1042 '),'SUP-1042');
  for(const id of ['', 'A'.repeat(101), 'SUP\n1042'])assert.equal(supplierOrderId.safeParse(id).success,false);
});
