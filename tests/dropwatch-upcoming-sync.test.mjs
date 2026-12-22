import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {dropwatchUpcomingWindow,forwardCalendarSelection} from '../src/lib/dropwatch-calendar.ts';

const freePrefix='x-rate-limit-rapid-free-plans-hard-limit';
const freeQuota=(remaining='30')=>({
  [freePrefix+'-limit']:'40',
  [freePrefix+'-remaining']:remaining,
  [freePrefix+'-reset']:'120',
});

const hooks=registerHooks({resolve(s,c,n){
  if(/dropwatch-sneakerdb-sync\.ts$/.test(c.parentURL??'')&&s.startsWith('./')&&!s.endsWith('.ts'))return n(s+'.ts',c);
  return n(s,c);
}});
let syncSneakerDb,tg4RequestBudget;
try{({syncSneakerDb,tg4RequestBudget}=await import('../src/lib/dropwatch-sneakerdb-sync.ts'));}
finally{hooks.deregister();}

test('Eastern today is stable across DST; accepted future facts extend through supported calendar rather than arbitrary 60-day truncation',()=>{
  assert.deepEqual(dropwatchUpcomingWindow(new Date('2026-12-07T04:59:59Z')),
    {start:'2026-12-06',through:'2099-12-31',end:'2100-01-01'});
  assert.deepEqual(dropwatchUpcomingWindow(new Date('2026-12-07T05:00:00Z')),
    {start:'2026-12-07',through:'2099-12-31',end:'2100-01-01'});
  assert.deepEqual(dropwatchUpcomingWindow(new Date('2027-03-14T07:00:00Z')),
    {start:'2027-03-14',through:'2099-12-31',end:'2100-01-01'});
});

test('near-term months remain navigable and distant cached facts appear without requiring a photo or date-window edit',()=>{
  const now=new Date('2026-12-06T12:00:00Z');
  const current=forwardCalendarSelection({},now,new Set(['2026-12']));
  assert.deepEqual(current.next,{year:2027,month:1});
  const next=forwardCalendarSelection({},now,new Set(['2026-12','2027-02']));
  assert.deepEqual(next.next,{year:2027,month:1});
  assert.ok(next.periods.some(p=>p.year===2027&&p.month===2));
  const far=forwardCalendarSelection({year:'2029',month:'5'},now,new Set(['2026-12','2029-05']));
  assert.deepEqual(far.current,{year:2029,month:5});
  assert.deepEqual(forwardCalendarSelection({},now,new Set(['2026-12','2027-01','2027-02'])).next,{year:2027,month:1});
});

test('TG4 queries ascending Eastern future facts, imports distant returned dates and never imports yesterday or extra pages',async t=>{
  const values={
    RAPIDAPI_KEY:'mock-credential',DROPWATCH_RAPIDAPI_KEY_ROTATED:'verified',DROPWATCH_TG4_FREE_HARD_CAP_VERIFIED:'verified',RAPIDAPI_MONTHLY_REQUEST_BUDGET:'30',
  };
  const saved=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));
  for(const [k,v] of Object.entries(values))process.env[k]=v;
  t.after(()=>{for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
  const calls=[],written=[];
  t.mock.method(globalThis,'fetch',async(input)=>{
    const url=new URL(input);
    calls.push(url);
    const brand=url.searchParams.get('brand');
    return Response.json({count:4,results:[
      {brand,name:'Past',sku:'DW01',releaseDate:'2026-12-05'},
      {brand,name:'January',sku:'DW02',releaseDate:'2027-01-04'},
      {brand,name:'Former cutoff day',sku:'DW03',releaseDate:'2027-02-04'},
      {brand,name:'Future beyond former cutoff',sku:'DW04',releaseDate:'2028-04-05'},
    ]},{headers:freeQuota()});
  });
  const client={rpc:(name,args)=>({
    abortSignal:async()=>{
      if(name==='dropwatch_claim_sneakerdb_run'){
        assert.deepEqual(args,{day_requested:'2026-12-06',max_requests:30});
        return {data:true,error:null};
      }
      assert.equal(name,'dropwatch_import_sneakerdb');
      written.push(...args.payload);
      return {data:args.payload.length,error:null};
    },
  })};
  const result=await syncSneakerDb(client,new Date('2026-12-06T16:00:00Z'));
  assert.equal(result.pages,6);
  assert.equal(calls[0].searchParams.get('brand'),'jordan');
  assert.ok(calls.every(url=>url.searchParams.get('releaseDate')==='gte:2026-12-06'&&url.searchParams.get('page')==='1'));
  assert.deepEqual([...new Set(written.map(row=>row.release_date))],['2027-01-04','2027-02-04','2028-04-05']);
  assert.equal(result.status,'ok');assert.deepEqual(result.incompleteBrands,[]);
});

test('TG4 can never be configured to claim a local budget above 38',()=>{
  for(const raw of [undefined,'','11','39','40','100','38.0','3e1']){
    assert.equal(tg4RequestBudget({RAPIDAPI_MONTHLY_REQUEST_BUDGET:raw}),null);
  }
  for(const budget of [12,30,38]){
    assert.equal(tg4RequestBudget({RAPIDAPI_MONTHLY_REQUEST_BUDGET:String(budget)}),budget);
  }
});

test('TG4 never contacts the provider without separate plan confirmation, and stops at missing or low quota',async t=>{
  const values={
    RAPIDAPI_KEY:'mock-credential',DROPWATCH_RAPIDAPI_KEY_ROTATED:'verified',RAPIDAPI_MONTHLY_REQUEST_BUDGET:'30',
    DROPWATCH_TG4_FREE_HARD_CAP_VERIFIED:'',
  };
  const saved=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));
  for(const [k,v] of Object.entries(values))process.env[k]=v;
  t.after(()=>{for(const [k,v] of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
  let headers={};
  const fetch=t.mock.method(globalThis,'fetch',async()=>Response.json({count:0,results:[]},{headers}));
  const client={rpc:(name)=>({abortSignal:async()=>{
    assert.equal(name,'dropwatch_claim_sneakerdb_run');
    return {data:true,error:null};
  }})};
  const now=new Date('2026-12-06T16:00:00Z');
  assert.equal((await syncSneakerDb(client,now)).status,'provider-cap-unverified');
  assert.equal(fetch.mock.callCount(),0);

  process.env.DROPWATCH_TG4_FREE_HARD_CAP_VERIFIED='verified';
  process.env.RAPIDAPI_MONTHLY_REQUEST_BUDGET='39';
  assert.equal((await syncSneakerDb(client,now)).status,'budget-not-configured');
  assert.equal(fetch.mock.callCount(),0);
  process.env.RAPIDAPI_MONTHLY_REQUEST_BUDGET='38';
  const stopped=await syncSneakerDb(client,now);
  assert.equal(stopped.pages,1);assert.equal(stopped.status,'partial');assert.equal(stopped.incompleteBrands.length,5);
  assert.equal(fetch.mock.callCount(),1);
  const insufficient=[
    {'x-ratelimit-requests-remaining':'30'},
    {...freeQuota(),[freePrefix+'-limit']:''},
    {...freeQuota(),[freePrefix+'-remaining']:''},
    {...freeQuota(),[freePrefix+'-reset']:''},
    {...freeQuota(),[freePrefix+'-reset']:'0'},
    {...freeQuota('50')},
    {...freeQuota('4'),'x-ratelimit-requests-remaining':'10'},
    {...freeQuota(),'x-ratelimit-requests-remaining':'4'},
  ];
  for(const sample of insufficient){
    headers=sample;
    const before=fetch.mock.callCount();
    assert.equal((await syncSneakerDb(client,now)).pages,1);
    assert.equal(fetch.mock.callCount(),before+1);
  }
});
