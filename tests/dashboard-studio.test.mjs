import test from 'node:test';
import assert from 'node:assert/strict';
import {dashboardModules,moveDashboardModule,normalizeDashboardPreferences,visibleDashboardModules} from '../src/lib/dashboard-studio.ts';

test('private workspace keeps buyer modules separate from seller controls',()=>{
  const input={theme:'light',order:['earnings','scan','scan','bad','saved'],pinned:['saved','quick-list'],hidden:['saved']};
  const prefs=normalizeDashboardPreferences(input,'buyer');
  assert.deepEqual(prefs,{theme:'midnight',order:['scan','saved','purchases','library','messages','chat','marketplace','live','alerts'],pinned:[],hidden:['saved']});
  assert.equal(dashboardModules('buyer','owner',true).some(m=>m.href.startsWith('/sell')),false);
  assert.equal(dashboardModules('seller','owner',false).some(m=>m.href.startsWith('/sell/post')),false);
  assert.equal(dashboardModules('seller','owner',true).find(m=>m.id==='shipping-presets').href,'/sell/post#shipping-presets');
});
test('pinning renders cards first without mutating preference order and hidden cards never render',()=>{
  const prefs=normalizeDashboardPreferences({order:['live','scan','saved'],pinned:['scan','saved'],hidden:['saved']},'buyer');
  assert.deepEqual(visibleDashboardModules(dashboardModules('buyer','owner',false),prefs).map(m=>m.id),['scan','live','purchases','library','messages','chat','marketplace','alerts']);
  assert.deepEqual(prefs.order.slice(0,3),['live','scan','saved']);
});
test('reordering does not mutate the old array, exceed bounds, or move unknown modules',()=>{
  const order=['scan','saved','alerts'];
  assert.deepEqual(moveDashboardModule(order,'saved',-1),['saved','scan','alerts']);
  assert.deepEqual(moveDashboardModule(order,'saved',1),['scan','alerts','saved']);
  assert.deepEqual(moveDashboardModule(order,'scan',-1),order);
  assert.deepEqual(moveDashboardModule(order,'unknown',1),order);
  assert.deepEqual(order,['scan','saved','alerts']);
});