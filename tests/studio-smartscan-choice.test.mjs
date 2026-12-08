import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const studio=source('src/app/sell/studio/studio.tsx');
const listing=source('src/app/sell/post/form.tsx');

test('Studio defaults to a regular broadcast, with no mounted scanner until explicitly enabled while live',()=>{
  assert.match(studio,/\[smartScanEnabled,setSmartScanEnabled\]=useState\(false\)/);
  assert.match(studio,/room.status!=='live'&&<fieldset/);
  assert.match(studio,/Regular Live Camera/);
  assert.match(studio,/SoldKicks SmartScan™ Camera/);
  assert.match(studio,/getVideoSource:activeSession\?\.live&&room.status==='live'&&smartScanEnabled\?getBroadcastVideo:undefined/);
  assert.match(listing,/studio\.getVideoSource&&<SharedScanner autoStart getVideoSource=\{studio.getVideoSource\}/);
});

test('the recognition toggle does not rekey, reconnect, or restart the broadcast camera',()=>{
  assert.match(studio,/const getBroadcastVideo=useCallback\(\(\)=>video\.current,\[\]\)/);
  assert.match(studio,/<BroadcastCamera session=\{activeSession\} onVideo=\{attachVideo\}\/>/);
  assert.match(studio,/onClick=\{\(\)=>setSmartScanEnabled\(value=>!value\)\}/);
  assert.match(studio,/<Broadcast key=\{room\.id\}/);
  assert.match(listing,/onCameraClose=\{studio\.onScannerClose\}/);
});

test('queue and auction preparation are separate seller choices; post flow retains its scanner and manual entry',()=>{
  assert.match(listing,/scanOpen&&<SmartScan onMatch=\{\(match,photo\)=>\{applyScan\(match,photo\);setScanOpen\(false\);\}\}/);
  assert.match(listing,/onClick=\{\(\)=>\{applyScan\(match,photo\);studio\.onScannerClose\(\);\}\}>Use for Live Queue/);
  assert.match(listing,/studio\.auctionAction\?\.\(match,studio\.onScannerClose\)/);
  assert.match(listing,/onClick=\{\(\)=>manualEntry\(\)\}>Manual Entry/);
  assert.match(studio,/if\(matches\.length!==1\)return null/);
  assert.match(studio,/setSelection\(matches\[0\]\.id\);close\(\)/);
});
