import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {liveReviewMs,liveReviewScore} from '../src/app/scan/live-review.ts';
import {smartScanCenterSize} from '../src/lib/smartscan-full-frame.ts';

test('3-second review favors a clear frame without forcing the camera into a square',()=>{
  assert.equal(liveReviewMs,3000);
  assert.deepEqual(smartScanCenterSize(1280,720),[1164,604]);
  assert.deepEqual(smartScanCenterSize(720,1280),[604,1164]);
  const score=(brightness,contrast,sharpness)=>liveReviewScore({brightness,contrast,sharpness});
  assert.equal(score(250,80,200),-1);
  assert.equal(score(125,0,0),-1);
  assert.ok(score(115,90,120)>score(118,95,9));
  const camera=readFileSync(new URL('../src/app/scan/live-camera.ts',import.meta.url),'utf8');
  assert.match(camera,/score>\(best\?\.score\?\?-1\)[\s\S]*?onUnresolved|onUnresolved\(photo,saved.candidate\)[\s\S]*?score>\(best\?\.score\?\?-1\)/);
  assert.match(camera,/signal.aborted\|\|!hasLiveFrame\(\)\|\|!canSample\(\)/);
  assert.match(camera,/signal.addEventListener\('abort',stop/);
});

test('public scanning and owner publishing share one review form, with no legacy bypass',()=>{
  const page=readFileSync(new URL('../src/app/scan/page.tsx',import.meta.url),'utf8');
  const scanner=readFileSync(new URL('../src/app/scan/scanner.tsx',import.meta.url),'utf8');
  const form=readFileSync(new URL('../src/app/scan/crowd-catalog-form.tsx',import.meta.url),'utf8');
  const route=readFileSync(new URL('../src/app/api/smartscan/crowd/route.ts',import.meta.url),'utf8');
  assert.match(page,/no sign-in needed/);
  assert.match(scanner,/Identifies the model\. Does not verify authenticity\./);
  assert.match(scanner,/reviewUnmatched&&fromCamera&&sheetCapture&&!scanIssue/);
  assert.match(form,/Admin Approve &amp; Lock/);
  assert.match(route,/hasSoldKicksAdminAccess\(user\)/);
  assert.match(route,/action==='admin-lock'&&!owner[\s\S]*?validateCrowdPhoto\(photo,input\)[\s\S]*?smartscan_crowd_vote/);
  assert.match(route,/user\?\.email_confirmed_at&&user.is_anonymous===false/);
  assert.match(route,/httpOnly:true/);
  assert.doesNotMatch(route,/storage\.from|upload\(/);
});
