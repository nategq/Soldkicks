import assert from 'node:assert/strict';
import test from 'node:test';
import {dropwatchRecentArchiveStart,forwardCalendarSelection} from '../src/lib/dropwatch-calendar.ts';

const december=new Date('2026-12-06T12:00:00Z');

test('December is the first period and arrows cross into 2027',()=>{
  const result=forwardCalendarSelection({},december);
  assert.deepEqual(result.current,{year:2026,month:12});
  assert.equal(result.previous,null);
  assert.deepEqual(result.next,{year:2027,month:1});
  assert.ok(result.periods.some(p=>p.year===2027&&p.month===0));
  assert.ok(result.periods.some(p=>p.year===2027&&p.month===4));
  assert.ok(result.periods.every(p=>p.year===2027||(p.year===2026&&p.month===12)));
});
test('old bookmarks return to the current month and reset pagination',()=>{
  const result=forwardCalendarSelection({year:'2025',month:'0',page:'7'},december);
  assert.deepEqual(result.current,{year:2026,month:12});
  assert.equal(result.page,1);
  assert.deepEqual(forwardCalendarSelection({year:'2026',month:'10'},december).current,result.current);
});
test('next full year and selected forward month stay addressable',()=>{
  assert.deepEqual(forwardCalendarSelection({year:'2027',month:'0'},december).current,{year:2027,month:0});
  const april=forwardCalendarSelection({year:'2027',month:'4'},december);
  assert.deepEqual(april.previous,{year:2027,month:3});
  assert.deepEqual(april.next,{year:2027,month:5});
});
test('calendar turns the year at Eastern midnight rather than UTC midnight',()=>{
  assert.deepEqual(forwardCalendarSelection({},new Date('2027-01-01T04:59:59Z')).current,{year:2026,month:12});
  assert.deepEqual(forwardCalendarSelection({},new Date('2027-01-01T05:00:00Z')).current,{year:2027,month:1});
});

test('only illustrated months are selectable and arrows skip empty months',()=>{
  const months=new Set(['2026-12','2027-03','2027-06']);
  const dec=forwardCalendarSelection({},december,months);
  assert.deepEqual(dec.periods,[{year:2026,month:12},{year:2027,month:3},{year:2027,month:6},{year:2027,month:0}]);
  assert.deepEqual(dec.next,{year:2027,month:3});
  const june=forwardCalendarSelection({year:'2027',month:'6'},december,months);
  assert.deepEqual(june.previous,{year:2027,month:3});
  assert.equal(june.next,null);
  const old=forwardCalendarSelection({year:'2027',month:'2',page:'3'},december,months);
  assert.deepEqual(old.current,{year:2026,month:12});
  assert.equal(old.page,1);
});
test('full-year is hidden if the year has no illustrated releases',()=>{
  const result=forwardCalendarSelection({year:'2027',month:'0'},december,new Set(['2026-12']));
  assert.deepEqual(result.periods,[{year:2026,month:12}]);
  assert.equal(result.next,null);
  assert.deepEqual(forwardCalendarSelection({},december,new Set()).periods,[]);
});

test('recent archive starts three Eastern calendar months before the current month',()=>{
  assert.equal(dropwatchRecentArchiveStart(new Date('2027-01-01T04:59:59Z')),'2026-09-01');
  assert.equal(dropwatchRecentArchiveStart(new Date('2027-01-01T05:00:00Z')),'2026-10-01');
});

test('public options include only populated recent, current and future months while default remains current',()=>{
  const cached=new Set(['2026-08','2026-09','2026-11','2026-12','2029-05','invalid']);
  const view=forwardCalendarSelection({},december,cached,true);
  assert.deepEqual(view.current,{year:2026,month:12});
  assert.deepEqual(view.previous,{year:2026,month:11});
  assert.deepEqual(view.next,{year:2029,month:5});
  assert.deepEqual(view.periods,[{year:2026,month:9},{year:2026,month:11},{year:2026,month:12},{year:2029,month:5},{year:2029,month:0}]);
  const archive=forwardCalendarSelection({year:'2026',month:'09',page:'2'},december,cached,true);
  assert.deepEqual(archive.current,{year:2026,month:9});
  assert.equal(archive.page,2);
  assert.deepEqual(archive.next,{year:2026,month:11});
  assert.deepEqual(forwardCalendarSelection({year:'2026',month:'08'},december,cached,true).current,{year:2026,month:12});
});

test('a past-only approved cache does not silently turn the default view into an archive',()=>{
  const view=forwardCalendarSelection({},december,new Set(['2026-09','2026-11']),true);
  assert.deepEqual(view.current,{year:2026,month:12});
  assert.deepEqual(view.previous,{year:2026,month:11});
  assert.equal(view.next,null);
});

test('an archived-only current month stays selectable but default skips to the next month with upcoming releases',()=>{
  const populated=new Set(['2026-12','2027-01','2027-10']);
  const upcoming=new Set(['2027-10']);
  const view=forwardCalendarSelection({},december,populated,true,upcoming);
  assert.deepEqual(view.current,{year:2027,month:10});
  assert.deepEqual(view.previous,{year:2027,month:1});
  assert.deepEqual(forwardCalendarSelection({year:'2026',month:'12'},december,populated,true,upcoming).current,{year:2026,month:12});
});
