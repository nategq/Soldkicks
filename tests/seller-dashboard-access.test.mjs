import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

const app=new URL('../src/lib/seller-dashboard-access.ts',import.meta.url);
const source=readFileSync(app,'utf8').replace("'./orders'",JSON.stringify(new URL('./orders.ts',app).href));
const {sellerDashboardAccess}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));

function viewerDb({verified=false,listings=0,paid=0,roleError=null,historyError=null}={}){
  const trace=[];
  const client={
    rpc(name){
      trace.push(['rpc',name]); return {maybeSingle:async()=>({error:roleError,data:{seller_verified:verified}})};
    },
    from(table){
      trace.push(['from',table]);
      const query={
        select(...args){trace.push(['select',...args]);return query;},
        eq(...args){trace.push(['eq',...args]);return query;},
        in(...args){trace.push(['in',...args]);return query;},
        async limit(n){trace.push(['limit',n]);return {count:table==='orders'?paid:listings,error:historyError};},
      };
      return query;
    },
  };
  return {client,trace};
}

test('verified sellers get access without reading private order data',async()=>{
  const {client,trace}=viewerDb({verified:true});
  assert.equal(await sellerDashboardAccess(client,'seller'), 'verified');
  assert.deepEqual(trace,[['rpc','my_marketplace_profile']]);
});

test('only own listings or paid own orders preserve seller history access; buyers see no seller dashboard',async()=>{
  for(const [history,expected] of [[{},'buyer'],[{listings:1},'legacy'],[{paid:1},'legacy']]){
    const {client,trace}=viewerDb(history);
    assert.equal(await sellerDashboardAccess(client,'seller'),expected);
    assert.equal(trace.filter(r=>r[0]==='eq'&&r[1]==='seller_id'&&r[2]==='seller').length,2);
    assert.deepEqual(trace.find(r=>r[0]==='in'),['in','status',['paid','awaiting_shipment','shipped','delivered']]);
    assert.equal(trace.filter(r=>r[0]==='select'&&r[1]==='id'&&r[2].head===true).length,2);
  }
});

test('supplier access requires current verification even for legacy sellers',async()=>{
  const {client,trace}=viewerDb({paid:1});
  assert.equal(await sellerDashboardAccess(client,'seller',false),'buyer');
  assert.equal(trace.length,1);
  const supplier=readFileSync(new URL('../src/lib/supplier-catalog-server.ts',import.meta.url),'utf8');
  assert.match(supplier,/scope==='seller'&&await sellerDashboardAccess\(await db\(\),user.id,false\)!=='verified'/);
});

test('an unreadable profile or history does not grant access',async()=>{
  const failure=new Error('database unavailable');
  await assert.rejects(sellerDashboardAccess(viewerDb({roleError:failure}).client,'seller'),failure);
  await assert.rejects(sellerDashboardAccess(viewerDb({historyError:failure}).client,'seller'),failure);
  assert.equal(await sellerDashboardAccess(viewerDb({historyError:failure,listings:1}).client,'seller'),'legacy');
});
