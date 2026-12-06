import assert from 'node:assert/strict';
import test from 'node:test';
import {dashboardModules,normalizeDashboardPreferences,visibleDashboardModules} from '../src/lib/dashboard-studio.ts';
const viewer='seller-a';

test('verified sellers keep every buyer module and have creator-only shortcuts',()=>{
  const buyer=dashboardModules('buyer','buyer-a',false);
  const seller=dashboardModules('seller',viewer,true);
  assert.ok(buyer.every(module=>seller.some(candidate=>candidate.id===module.id && candidate.href===module.href)));
  assert.ok(seller.some(m=>m.id==='host'&&m.href==='/sell/studio'));
  assert.ok(seller.some(m=>m.id==='storefront'&&m.href==='/sellers/seller-a?view=settings'));
  assert.ok(seller.some(m=>m.id==='shipping-presets'&&m.href==='/sell/post#shipping-presets'));
  assert.ok(!buyer.some(m=>m.id==='quick-list'||m.id==='seller-tools'||m.id==='host'));
});

test('legacy sellers keep ordinary and order access, but cannot receive seller unlock controls',()=>{
  const modules=dashboardModules('seller',viewer,false);
  assert.ok(modules.some(m=>m.id==='ship'));
  assert.ok(modules.some(m=>m.id==='purchases'));
  for(const id of ['quick-list','storefront','shipping-presets','host','seller-tools']){
    assert.ok(!modules.some(m=>m.id===id),id);
  }
});

test('workspaces respect disabled-feature gates and discard invalid buyer pins',()=>{
  const modules=dashboardModules('buyer','buyer-a',false,{chat:false,library:false});
  assert.ok(!modules.some(m=>m.id==='chat'||m.id==='library'));
  const prefs=normalizeDashboardPreferences({order:['chat','library','purchases','earnings'],pinned:['library','earnings','purchases'],hidden:[]},'buyer');
  assert.ok(!prefs.order.includes('earnings'));
  assert.deepEqual(visibleDashboardModules(modules,prefs)[0]?.id,'purchases');
});
