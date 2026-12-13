import assert from 'node:assert/strict';
import test from 'node:test';
import {buyerOrderActivity,buyerOrderActivityHref} from '../src/lib/buyer-order-activity.ts';

const rows=Object.freeze([
 {id:'1',status:'paid'},{id:'2',status:'delivered'},{id:'3',status:'pending'},
 {id:'4',status:'shipped'},{id:'5',status:'awaiting_shipment'},
 {id:'6',status:'cancelled'},{id:'7',status:'unexpected_legacy_state'},
]);

test('counts only supplied rows and keeps each row in exactly one status group',()=>{
 const result=buyerOrderActivity(rows,'preparing');
 assert.deepEqual(result.counts,{all:7,pending:1,preparing:2,shipped:1,delivered:1,other:2});
 assert.deepEqual(result.visible.map(row=>row.id),['1','5']);
 assert.deepEqual(buyerOrderActivity(rows,'other').visible.map(row=>row.id),['6','7']);
 assert.deepEqual(buyerOrderActivity(rows,'not-a-filter').visible,rows);
});

test('empty filters report zero without losing the selected category',()=>{
 const result=buyerOrderActivity([],'delivered');
 assert.equal(result.selected.id,'delivered');
 assert.equal(result.counts.all,0);
 assert.deepEqual(result.visible,[]);
});

test('order activity links reuse the buyer purchases entry and order list anchor',()=>{
 assert.equal(buyerOrderActivityHref('all'),'/profile?view=purchases#purchases');
 assert.equal(buyerOrderActivityHref('shipped'),'/profile?view=purchases&purchaseStatus=shipped#purchases');
});
