import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {ordinaryBetaStates,ordinaryBetaShipTo,ordinaryOregonPilotShipTo,sameOrdinaryShipTo} from '../src/lib/ordinary-beta-shipping.ts';

const shipTo=(overrides={})=>({name:'Test buyer',address:{line1:'123 Fixture Way',city:'Detroit',
  state:'MI',country:'US',postal_code:'48201',...overrides}});
test('beta supports 49 state codes and rejects NY addresses even with changed state or ZIP',()=>{
  assert.equal(new Set(ordinaryBetaStates).size,49);
  for(const input of [shipTo({state:' NY '}),shipTo({state:'nY'}),shipTo({state:'New York'}),
    shipTo({state:'CT',postal_code:'06390'}),shipTo({state:'NJ',postal_code:'10001-1234'}),
    shipTo({state:'NJ',postal_code:'00501'}),shipTo({state:'PA',postal_code:'14901'}),
    shipTo({state:'PR'}),shipTo({state:'DC'}),shipTo({country:'CA'}),shipTo({postal_code:''}),
    shipTo({state:'',postal_code:'48201'}),shipTo({line1:'Hello\nNew York'})]){
    assert.equal(ordinaryBetaShipTo.safeParse(input).success,false);
  }
  assert.equal(ordinaryBetaShipTo.safeParse(shipTo({state:' mi '})).data.address.state,'MI');
  assert.equal(ordinaryBetaShipTo.safeParse(shipTo({state:'HI',postal_code:'96813'})).success,true);
  assert.equal(ordinaryBetaShipTo.safeParse(shipTo({state:'AK',postal_code:'99501'})).success,true);
});
test('live Oregon pilot filters other destinations without altering existing shipping shape',()=>{
  const valid=ordinaryBetaShipTo.parse(shipTo({state:'OR',postal_code:'97201'}));
  assert.equal(ordinaryOregonPilotShipTo(valid),true);
  for(const addr of [shipTo({state:'WA',postal_code:'97201'}),shipTo({state:'OR',postal_code:'48201'}),shipTo()]){
    assert.equal(ordinaryOregonPilotShipTo(ordinaryBetaShipTo.parse(addr)),false);
  }
});
test('only an exact normalized fulfillment destination matches the reservation',()=>{
  assert.equal(sameOrdinaryShipTo(shipTo({line2:null}),shipTo()),true);
  assert.equal(sameOrdinaryShipTo(shipTo({state:' mi ',city:' Detroit '}),shipTo()),true);
  assert.equal(sameOrdinaryShipTo(shipTo({line2:'Apt 2'}),shipTo()),false);
  assert.equal(sameOrdinaryShipTo(shipTo({state:'NY'}),shipTo({state:'NY'})),false);
  assert.equal(sameOrdinaryShipTo(shipTo({postal_code:'48202'}),shipTo()),false);
});
test('independent listing uses the shipping form before entering Stripe Checkout',()=>{
  const read=path=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
  assert.match(read('components/ListingCard.tsx'),/path==='checkout'&&item\.ordinary_buy_now\)\{setShowShipTo\(true\);return;/);
  assert.match(read('components/OrdinaryBetaShippingForm.tsx'),/send\('ordinary-buy-now\/checkout',\{listingId,shipTo:shipTo\.data\}\)/);
  const checkout=read('app/api/ordinary-buy-now/checkout/route.ts');
  assert.ok(checkout.indexOf('if(!destination.success)')<checkout.indexOf("db.rpc('reserve_ordinary_buy_now'"));
  assert.ok(checkout.indexOf('if(!attempt.data)')<checkout.indexOf('config.stripe.checkout.sessions.create'));
  const settle=read('app/api/ordinary-buy-now/checkout-events/route.ts');
  assert.ok(settle.indexOf('!sameOrdinaryShipTo')<settle.indexOf("db.rpc('settle_ordinary_buy_now'"));
});
