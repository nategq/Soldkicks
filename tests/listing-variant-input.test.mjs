import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='./footwear-sizing'&&ctx.parentURL?.includes('/src/lib/'))return next('./footwear-sizing.ts',ctx);
  if(spec==='./market'&&ctx.parentURL?.includes('/src/lib/'))return next('./market.ts',ctx);
  if(spec==='./listing-footwear-category'&&ctx.parentURL?.includes('/src/lib/'))return next('./listing-footwear-category.ts',ctx);
  if(spec==='./localized-footwear'&&ctx.parentURL?.includes('/src/lib/'))return next('./localized-footwear.ts',ctx);
  return next(spec,ctx);
}});
const {readAdditionalListingVariants,validateListingVariants}=await import('../src/lib/listing-variant-input.ts');
hooks.deregister();

const row=(us_size,price_cents,available_units,footwear_sizing='mens',size_system='US')=>({us_size,price_cents,available_units,footwear_sizing,size_system});
const primary={system:'US',footwear:'mens'};
test('keeps each size, its cents price, and its exact integer inventory together',()=>{
  const form=new FormData();
  for(const [size,price,units] of [['9','320.93','2'],['10.5','355','4'],['12','410','0']]){
    form.append('variant_size',size);
    form.append('variant_price',price);
    form.append('variant_units',units);
    form.append('variant_footwear_sizing','');
    form.append('variant_size_system','');
  }
  const expected=[row(9,32093,2),row(10.5,35500,4),row(12,41000,0)];
  assert.deepEqual(readAdditionalListingVariants(form,primary),expected);
  assert.deepEqual(validateListingVariants(expected,{mustHaveStock:true}),expected);
  assert.deepEqual(validateListingVariants([row(42.5,500,8,'mens','EU')]),[row(42.5,500,8,'mens','EU')]);
});

test('rejects duplicate sizes, wrong size scale, negative or fractional units, and no publish stock',()=>{
  assert.throws(()=>validateListingVariants([row(10,7000,1),row(10,8000,1)]),/only once/);
  assert.throws(()=>validateListingVariants([row(10,7000,1,'mens','EU')]),/EU sizes/);
  for(const bad of [row(10.25,7000,1),row(9,499,1),row(9,7000,2.5),row(9,7000,-1),row(9,7000,10001)]){
    assert.throws(()=>validateListingVariants([bad]));
  }
  assert.throws(()=>validateListingVariants([row(10,7000,0)],{mustHaveStock:true}),/at least one size/);
});

test('rejects missing, fractional quantity, or injected extra form values instead of falling back',()=>{
  const form=new FormData();
  form.append('variant_size','10');
  form.append('variant_price','100.00');
  form.append('variant_footwear_sizing','womens');
  form.append('variant_size_system','US');
  assert.throws(()=>readAdditionalListingVariants(form,primary),/Invalid size rows/);
  form.append('variant_units','2.5');
  assert.throws(()=>readAdditionalListingVariants(form,primary),/extra size/);
  form.set('variant_units',new Blob(['2']));
  assert.throws(()=>readAdditionalListingVariants(form,primary),/extra size/);
});

test('the same exact number in men’s and women’s ladders is valid and never converted',()=>{
  const mixed=[row(10,7000,2),row(10,8300,1,'womens'),row(42.5,15000,2,'womens','EU')];
  assert.deepEqual(validateListingVariants(mixed,{mustHaveStock:true}),mixed);
  assert.throws(()=>validateListingVariants([row(10,7000,1,'unisex')]));
});

test('one physical Nike size cannot be stocked twice under US and EU aliases',()=>{
  const rows=[row(9,5000,1,'mens','US'),row(42.5,5100,1,'mens','EU')];
  assert.throws(()=>validateListingVariants(rows,{brand:'Nike',category:'men'}),/physical size only once/);
  assert.deepEqual(validateListingVariants(rows,{brand:'Unknown',category:'men'}),rows);
});
