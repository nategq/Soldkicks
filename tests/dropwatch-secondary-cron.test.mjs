import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('primary 4 a.m. ET and secondary 9:30 a.m. ET DropWatch crons are scheduled in UTC',()=>{
  const {crons}=JSON.parse(read('vercel.json'));
  assert.deepEqual(crons,[
    {path:'/api/cron/dropwatch',schedule:'0 9 * * *'},
    {path:'/api/cron/dropwatch?check=secondary',schedule:'30 14 * * *'},
  ]);
});

test('secondary check skips RapidAPI providers so it cannot double-spend budgets',()=>{
  const route=read('src/app/api/cron/dropwatch/route.ts');
  assert.match(route,/searchParams\.get\('check'\)==='secondary'/);
  assert.match(route,/secondary\?\{status:'skipped-secondary-check'\}:await syncSneakerDb\(client\)/);
  assert.match(route,/stockX=secondary\?\{status:'skipped-secondary-check'\}/);
  // Cheap idempotent work still runs on the secondary check.
  assert.match(route,/dropwatch_import_approved/);
  assert.match(route,/discoverDropwatchPhotos\(client\)/);
});
