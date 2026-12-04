import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const hooks=registerHooks({resolve(spec,ctx,next){
  if(spec==='./market'&&ctx.parentURL?.includes('/src/lib/'))return next('./market.ts',ctx);
  return next(spec,ctx);
}});
const {readAdditionalListingVariants,validateListingVariants}=await import('../src/lib/listing-variant-input.ts');
hooks.deregister();

const row=(us_size,price_cents,available_units)=>({us_size,price_cents,available_units});
test('keeps each size, its cents price, and its exact integer inventory together',()=>{
  const form=new FormData();
  for(const [size,price,units] of [['9','320.93','2'],['10.5','355','4'],['12','410','0']]){
    form.append('variant_size',size);
    form.append('variant_price',price);
    form.append('variant_units',units);
  }
  const expected=[row(9,32093,2),row(10.5,35500,4),row(12,41000,0)];
  assert.deepEqual(readAdditionalListingVariants(form),expected);
  assert.deepEqual(validateListingVariants(expected,'US',{mustHaveStock:true}),expected);
  assert.deepEqual(validateListingVariants([row(42.5,500,8)],'EU'),[row(42.5,500,8)]);
});

test('rejects duplicate sizes, wrong size scale, negative or fractional units, and no publish stock',()=>{
  assert.throws(()=>validateListingVariants([row(10,7000,1),row(10,8000,1)],'US'),/only once/);
  assert.throws(()=>validateListingVariants([row(10,7000,1)],'EU'),/EU sizes/);
  for(const bad of [row(10.25,7000,1),row(9,499,1),row(9,7000,2.5),row(9,7000,-1),row(9,7000,10001)]){
    assert.throws(()=>validateListingVariants([bad],'US'));
  }
  assert.throws(()=>validateListingVariants([row(10,7000,0)],'US',{mustHaveStock:true}),/at least one size/);
});

test('rejects missing, fractional quantity, or injected extra form values instead of falling back',()=>{
  const form=new FormData();
  form.append('variant_size','10');
  form.append('variant_price','100.00');
  assert.throws(()=>readAdditionalListingVariants(form),/Invalid size rows/);
  form.append('variant_units','2.5');
  assert.throws(()=>readAdditionalListingVariants(form),/extra size/);
  form.set('variant_units',new Blob(['2']));
  assert.throws(()=>readAdditionalListingVariants(form),/extra size/);
});
