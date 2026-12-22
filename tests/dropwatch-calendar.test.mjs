import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calendarBrandBySlug,calendarBrandForName,calendarBrands,calendarDateRange,calendarFilters,
  calendarYear,shiftCalendarMonth,featuredReleaseHref,homeDrops,officialBrandRelease,groupUpcomingDrops,upcomingGridState,
  easternCalendarDay,nextEasternCalendarDay,selectMonthlyHomepageDrops,selectPublishedHomepageDrops,
  activeDropWatchCapacity,activeDropWatchExpiry,dropwatchLaunchExpiry,selectActiveDropWatch,forwardCalendarSelection,selectDropWatchGraceReleases,sortHomepageChronological,dropwatchUpcomingWindow,
} from '../src/lib/dropwatch-calendar.ts';

test('nine supported brands resolve to their own calendar paths',()=>{
  assert.deepEqual(calendarBrands.map(b=>b.slug),['jordan','nike','reebok','adidas','new-balance','asics','puma','timberland','gucci']);
  assert.equal(calendarBrandForName('  NEW BALANCE ')?.slug,'new-balance');
  assert.equal(calendarBrandBySlug('unsupported'),undefined);
  assert.equal(calendarBrandForName('  PUMA  ')?.slug,'puma');
  assert.equal(calendarBrandForName('Timberland')?.slug,'timberland');
  assert.equal(featuredReleaseHref({brand:'Timberland',id:'boot',release_date:'2026-11-28'}),'/releases/timberland?featured=boot&year=2026');
  assert.equal(featuredReleaseHref({brand:'Jordan',id:'selected',release_date:'2027-01-07'}),'/releases/jordan?featured=selected&year=2027');
  assert.equal(featuredReleaseHref({brand:'Other',id:'selected',release_date:null}),'/releases/selected');
});

test('Eastern year and half-open month and year boundaries',()=>{
  assert.equal(calendarYear(new Date('2027-01-01T02:00:00Z')),2026);
  assert.deepEqual(calendarFilters({year:'2027',month:'02',page:'2'},2026),{year:2027,month:2,page:2});
  assert.deepEqual(calendarFilters({year:'2027x',month:['2'],page:'-1'},2026),{year:2026,month:0,page:1});
  assert.deepEqual(calendarDateRange(2026,12),{start:'2026-12-01',end:'2027-01-01'});
  assert.deepEqual(calendarDateRange(2026,0),{start:'2026-01-01',end:'2027-01-01'});
});

test('Official links cannot accidentally point to an editorial or lookalike host',()=>{
  const forLink=source_url=>officialBrandRelease({brand:'Jordan',source_url});
  assert.deepEqual(forLink('https://www.nike.com/launch/t/sneaker'),{url:'https://www.nike.com/launch/t/sneaker',exact:true});
  assert.deepEqual(forLink('https://nike.com.example/launch/t/sneaker'),{url:'https://www.nike.com/launch/',exact:false});
  assert.equal(forLink('https://www.nike.com@bad.example/launch').exact,false);
  assert.equal(officialBrandRelease({brand:'PUMA',source_url:'https://us.puma.com/us/en/pd/shoe/12345'}).exact,true);
  assert.equal(officialBrandRelease({brand:'Timberland',source_url:'https://www.timberland.com.bad.example/en-us/releases'}).exact,false);
});

test('Homepage puts the earliest launch day first and Jordan leads its day',()=>{
  const drop=(id,brand,release_date,release_at=null,featured=false)=>({id,brand,release_date,release_at,featured});
  const found=homeDrops([
    drop('later','Jordan','2026-12-08',null,true),
    drop('nike','Nike','2026-12-04','2026-12-04T15:00:00Z'),
    drop('jordan','Jordan','2026-12-04','2026-12-04T17:00:00Z'),
    drop('earliest','ASICS','2026-12-03'),
    drop('tbd','Jordan',null),
  ]);
  assert.deepEqual(found.map(d=>d.id),['earliest','jordan','nike','later','tbd']);
});

test('a near-term Jordan gets a slot without displacing the earliest upcoming drop',()=>{
  const nike=Array.from({length:6},(_,index)=>({id:'nike-'+index,brand:'Nike',release_date:'2026-12-04',release_at:null,featured:false}));
  const jordan={id:'jordan',brand:'Jordan',release_date:'2026-12-05',release_at:null,featured:false};
  const picks=homeDrops([...nike,jordan]);
  assert.equal(picks[0].id,'nike-0');
  assert.equal(picks[5].id,'jordan');
  assert.equal(homeDrops([...nike,{...jordan,release_date:'2026-12-12'}])[5].id,'nike-5');
});

test('homepage pins Jordan and Nike regardless of other brands’ launch dates',()=>{
  const make=(id,brand,release_date)=>({id,brand,release_date,release_at:null});
  const nike=make('n','Nike','2026-12-08');
  const groups=groupUpcomingDrops([nike,make('j2','Jordan','2026-12-09'),nike,make('j1','Jordan','2026-12-08'),make('a','adidas','2026-12-04')]);
  assert.deepEqual(groups.map(x=>x.slug),['jordan','nike','adidas','new-balance','asics','reebok','puma','timberland','gucci']);
  assert.deepEqual(groups[0].drops.map(x=>x.id),['j1','j2']);
  assert.equal(groups[1].drops.length,1);
  assert.ok(groups.some(x=>x.slug==='gucci'));
});

test('timed cards leave the homepage at their exact launch boundary',()=>{
  const first={id:'first',launchAt:100};
  const second={id:'second',launchAt:150};
  const dateOnly={id:'date-only',launchAt:null};
  const cards=[first,second,dateOnly];
  assert.deepEqual(upcomingGridState(cards,null),{visible:cards,nextExpiry:null});
  assert.deepEqual(upcomingGridState(cards,99),{visible:cards,nextExpiry:100});
  assert.deepEqual(upcomingGridState(cards,100),{visible:[second,dateOnly],nextExpiry:150});
  assert.deepEqual(upcomingGridState(cards,150),{visible:[dateOnly],nextExpiry:null});
});

test('homepage uses the Eastern month, caps upcoming inventory globally and shows only approved later slots',()=>{
  const drops=Array.from({length:31},(_,index)=>({
    id:String(index+1).padStart(2,'0'),brand:index===12?'Jordan':'New Balance',release_date:'2026-12-01',release_at:null,
    imageUrl:index===15?'/upload':null,rssPhotoUrl:index===29||index===30?'/approved-photo':null,
  }));
  const draft=[...drops].reverse();
  draft.push({...drops[0],id:'future',release_date:'2027-01-01'}, {...drops[0],id:'unknown',release_date:null},
    {...drops[0],id:'expired',release_at:'2026-12-01T04:00:00Z'});
  const view=selectMonthlyHomepageDrops(draft,new Date('2026-12-01T05:00:00Z'));
  assert.deepEqual(view.visible.map(drop=>drop.id),[...drops.slice(0,25).map(drop=>drop.id),'30']);
  assert.equal(view.awaitingApproval,4);
  assert.deepEqual(selectMonthlyHomepageDrops(draft,new Date('2027-01-01T04:59:59Z')).visible,[]);
  assert.deepEqual(selectMonthlyHomepageDrops(draft,new Date('2027-01-01T05:00:00Z')).visible.map(drop=>drop.id),['future']);
});

test('Eastern renewal occurs at local midnight, including daylight saving changes',()=>{
  assert.equal(easternCalendarDay(new Date('2026-12-01T04:59:59Z')),'2026-11-30');
  assert.equal(nextEasternCalendarDay(Date.parse('2026-11-01T04:00:00Z')),Date.parse('2026-11-02T05:00:00Z'));
});

test('calendar month arrows cross year boundaries and respect limits',()=>{
  assert.deepEqual(shiftCalendarMonth(2026,12,1),{year:2027,month:1});
  assert.deepEqual(shiftCalendarMonth(2026,1,-1),{year:2025,month:12});
  assert.equal(shiftCalendarMonth(2000,1,-1),null);
  assert.equal(shiftCalendarMonth(2099,12,1),null);
});

test('homepage gives the matching women’s and men’s release one card and fills the next slot',()=>{
  const common={brand:'New Balance',model_name:'District Vision x NB SuperComp Rebel',
    colorway:'Grey Matter with Slate Grey',retail_price_cents:19999,release_date:'2026-12-08',
    release_at:'2026-12-08T05:00:00Z',imageUrl:null,rssPhotoUrl:'/approved'};
  const womens={...common,id:'a',style_code_sku:'WREBX42F',model_name:common.model_name+" (Women's)"};
  const mens={...common,id:'b',style_code_sku:'MREBX2NN'};
  const anotherColor={...womens,id:'c',colorway:'Blue'};
  const laterRelease={...womens,id:'d',release_date:'2026-12-09',release_at:'2026-12-09T05:00:00Z'};
  const next={...common,id:'e',model_name:'1890A',release_date:'2026-12-10',release_at:'2026-12-10T05:00:00Z'};
  assert.deepEqual(selectMonthlyHomepageDrops([womens,mens,anotherColor,laterRelease,next],new Date('2026-12-04T22:57:00Z')).visible.map(x=>x.id),['b','c','d','e']);
  assert.equal(selectMonthlyHomepageDrops([womens,mens],new Date('2026-12-04T22:57:00Z')).visible[0].sharedSizing,true);
  assert.equal(selectMonthlyHomepageDrops([mens],new Date('2026-12-04T22:57:00Z')).visible[0].sharedSizing,undefined);
  assert.deepEqual(selectMonthlyHomepageDrops([womens,{...mens,rssPhotoUrl:null}],new Date('2026-12-04T22:57:00Z')).visible.map(x=>x.id),['a']);
});

const homepageNow=new Date('2026-12-05T21:00:00Z');
const liveDrop=(id,brand,release_date,status='confirmed',release_at=null)=>({id,brand,release_date,release_at,imageUrl:null,rssPhotoUrl:null,status});
test('homepage keeps Jordan and Nike first and all upcoming releases across months',()=>{
  const releases=[...Array.from({length:40},(_,i)=>liveDrop('nb-'+i,'New Balance','2026-12-31')),
    liveDrop('jordan-today','Jordan','2026-12-05'),liveDrop('jordan-next','Jordan','2027-01-01'),
    liveDrop('nike','Nike','2026-12-09')];
  const groups=selectPublishedHomepageDrops(releases,homepageNow);
  assert.deepEqual(groups.slice(0,2).map(g=>g.slug),['jordan','nike']);
  assert.deepEqual(groups[0].drops.map(d=>d.id),['jordan-today','jordan-next']);
  assert.equal(groups.flatMap(g=>g.drops).length,43);
});

test('quiet brands fill to four with the most recent confirmed week and newer drops displace them',()=>{
  const row=(id,date,status,release_at)=>liveDrop(id,'Jordan',date,status,release_at);
  const older=[row('expired','2026-11-28'),row('week edge','2026-11-29'),row('fourth','2026-12-01'),
    row('third','2026-12-02'),row('second','2026-12-04'),row('rumor','2026-12-05','rumored','2026-12-05T14:00:00Z'),
    row('today','2026-12-05','confirmed','2026-12-05T15:00:00Z')];
  const ids=rows=>selectPublishedHomepageDrops(rows,homepageNow)[0].drops.map(d=>d.id);
  assert.deepEqual(ids(older),['today','second','third','fourth']);
  assert.deepEqual(ids([...older,row('new','2026-12-12')]),['new','today','second','third']);
  assert.deepEqual(ids(older.filter(d=>d.id==='expired'||d.id==='week edge')),['week edge']);
  assert.deepEqual(ids([...older,...Array.from({length:5},(_,i)=>row('upcoming-'+i,'2026-12-12'))]),
    ['upcoming-0','upcoming-1','upcoming-2','upcoming-3','upcoming-4']);
});

const activeFixture=(id,brand='Jordan',fields={})=>({
  id,brand,release_date:'2026-12-08',release_at:null,status:'confirmed',featured:false,imageUrl:'/cleared',rssPhotoUrl:null,
  ...fields,
});

test('the active homepage mix uses the existing six-card row and published cache only',()=>{
  const candidates=['Jordan','Nike','Adidas'].flatMap(brand=>
    Array.from({length:50},(_,index)=>activeFixture(brand+'-'+String(index).padStart(2,'0'),brand)));
  const now=new Date('2026-12-05T22:00:00Z');
  assert.equal(activeDropWatchCapacity,6);
  assert.deepEqual(selectActiveDropWatch(candidates,now).map(row=>row.brand),['Jordan','Adidas','Nike','Jordan','Adidas','Nike']);
  const mix=selectActiveDropWatch(candidates,now,100);
  assert.deepEqual(['Jordan','Nike','Adidas'].map(brand=>mix.filter(row=>row.brand===brand).length),[38,28,34]);
  assert.deepEqual(selectActiveDropWatch(candidates.toReversed(),now).map(row=>row.id),
    selectActiveDropWatch(candidates,now).map(row=>row.id));
});

test('the eight-card homepage shelf favors four Jordans, two Nikes and two other releases, with cache-only fallback',()=>{
  const now=new Date('2026-12-05T22:00:00Z');
  const rows=['Jordan','Nike','Adidas'].flatMap(brand=>
    Array.from({length:8},(_,i)=>activeFixture(brand+'-'+i,brand)));
  const mix={jordan:50,nike:25,other:25};
  const normally=selectActiveDropWatch(rows,now,8,mix);
  assert.deepEqual(['Jordan','Nike','Adidas'].map(brand=>normally.filter(r=>r.brand===brand).length),[4,2,2]);
  const sparse=selectActiveDropWatch(rows.filter(r=>r.brand!=='Jordan'||r.id==='Jordan-0'),now,8,mix);
  assert.equal(sparse.length,8);
  assert.equal(new Set(sparse.map(r=>r.id)).size,8);
  assert.equal(sparse.filter(r=>r.brand==='Jordan').length,1);
});

test('an exact launch stays for 24 hours then refills from published local facts',()=>{
  const launch='2026-12-05T22:00:00Z';
  const now=new Date(launch);
  const candidates=[
    activeFixture('launch','Jordan',{release_date:'2026-12-05',release_at:launch}),
    activeFixture('same-day-date-only','Jordan',{release_date:'2026-12-05'}),
    activeFixture('fallback-nike','Nike'),
    activeFixture('fallback-adidas','Adidas'),
    activeFixture('fallback-other','Gucci'),
    activeFixture('rumor','Nike',{status:'rumored'}),
    activeFixture('past','Jordan',{release_date:'2026-12-03'}),
    activeFixture('distant','Jordan',{release_date:'2027-02-15'}),
    activeFixture('unlicensed','Jordan',{imageUrl:null}),
    activeFixture('no-date','Jordan',{release_date:null}),
  ];
  assert.deepEqual(selectActiveDropWatch(candidates,new Date(now.getTime()-1),1).map(row=>row.id),['launch']);
  assert.deepEqual(selectActiveDropWatch(candidates,now,3).map(row=>row.id),['launch','fallback-adidas','fallback-nike']);
  assert.deepEqual(selectActiveDropWatch(candidates,new Date('2026-12-06T21:59:59.999Z'),1).map(row=>row.id),['launch']);
  assert.deepEqual(selectActiveDropWatch(candidates,new Date('2026-12-06T22:00:00Z'),1).map(row=>row.id),['same-day-date-only']);
  assert.deepEqual(selectActiveDropWatch(candidates,new Date('2026-12-07T05:00:00Z'),1).map(row=>row.id),['unlicensed']);
  assert.deepEqual(selectActiveDropWatch(candidates.filter(row=>['rumor','past','unlicensed','no-date'].includes(row.id)),now).map(row=>row.id),['unlicensed']);
  assert.deepEqual(selectActiveDropWatch([activeFixture('far','Jordan',{release_date:'2028-06-01',imageUrl:null})],now).map(row=>row.id),['far']);
  assert.deepEqual(selectActiveDropWatch(candidates.filter(row=>row.brand!=='Jordan'&&row.brand!=='Nike'),now,1).map(row=>row.id),['fallback-adidas']);
});

test('date-only releases stay upcoming until local midnight including fall daylight transition',()=>{
  assert.equal(dropwatchLaunchExpiry(activeFixture('fall','Jordan',{release_date:'2026-11-01'})),
    Date.parse('2026-11-02T05:00:00Z'));
  assert.equal(activeDropWatchExpiry(activeFixture('fall','Jordan',{release_date:'2026-11-01'})),
    Date.parse('2026-11-03T05:00:00Z'));
  assert.equal(dropwatchLaunchExpiry(activeFixture('bad','Jordan',{release_date:'2026-02-30'})),null);
});

test('calendar selection reaches an approved whole month beyond the provider sourcing horizon',()=>{
  const now=new Date('2026-12-05T22:00:00Z');
  const selection=forwardCalendarSelection({year:'2029',month:'05'},now,new Set(['2026-12','2027-05','2029-05']));
  assert.deepEqual(selection.current,{year:2029,month:5});
  assert.deepEqual(calendarDateRange(selection.current.year,selection.current.month),{start:'2029-05-01',end:'2029-06-01'});
});

test('the default calendar grace crosses a month boundary for an 11 p.m. Eastern launch',()=>{
  const drop=activeFixture('month-end','Nike',{release_date:'2026-12-31',release_at:'2027-01-01T04:00:00Z'});
  const yesterday=activeFixture('older','Jordan',{release_date:'2026-12-30',release_at:'2026-12-31T04:00:00Z'});
  const pool=[drop,yesterday,{...drop,id:'rumor',status:'rumored'},{...drop,id:'missing',imageUrl:null}];
  assert.deepEqual(selectDropWatchGraceReleases(pool,new Date('2027-01-01T05:00:00Z')).map(row=>row.id),['month-end','missing']);
  assert.deepEqual(selectDropWatchGraceReleases(pool,new Date('2027-01-02T04:00:00Z')),[]);
});

test('current and next two months remain navigable even before data; verified months two years away are not hidden',()=>{
  const now=new Date('2026-12-22T17:00:00Z');
  const selection=forwardCalendarSelection({year:'2028',month:'11'},now,new Set(['2027-02','2028-11']),true,new Set(['2027-02','2028-11']));
  assert.deepEqual(selection.current,{year:2028,month:11});
  for(const p of [{year:2026,month:12},{year:2027,month:1},{year:2027,month:2},{year:2028,month:11}])assert.ok(selection.periods.some(x=>x.year===p.year&&x.month===p.month));
  assert.deepEqual(dropwatchUpcomingWindow(now),{start:'2026-12-22',through:'2099-12-31',end:'2100-01-01'});
  const all=Array.from({length:20},(_,i)=>activeFixture('release-'+i,'Nike',{release_date:'2028-06-01',imageUrl:null}));
  assert.equal(selectPublishedHomepageDrops(all,now).flatMap(x=>x.drops).length,20);
});
test('featured mix stays weighted but displayed dates can be chronological and other lanes prefer nearest date',()=>{
  const now=new Date('2026-12-22T17:00:00Z');
  const rows=[activeFixture('j-later','Jordan',{release_date:'2027-01-02'}),activeFixture('n-near','Nike',{release_date:'2026-12-24'}),
    activeFixture('other-later','Adidas',{release_date:'2027-01-03'}),activeFixture('other-near','ASICS',{release_date:'2026-12-23'})];
  const selected=selectActiveDropWatch(rows,now,3,{jordan:50,nike:25,other:25});
  assert.deepEqual(sortHomepageChronological(selected).map(x=>x.id),['other-near','n-near','j-later']);
});
