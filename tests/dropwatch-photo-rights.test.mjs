import test from 'node:test';
import assert from 'node:assert/strict';
import {kicksDbPhotosLicensed,licensedRssPublishers} from '../src/lib/dropwatch-photo-rights.ts';

test('photos stay private unless their source rights were explicitly configured',()=>{
  assert.equal(kicksDbPhotosLicensed(''),false);
  assert.equal(kicksDbPhotosLicensed('true'),false);
  assert.equal(kicksDbPhotosLicensed('verified'),true);
  assert.deepEqual(licensedRssPublishers(''),[]);
  assert.deepEqual(licensedRssPublishers('*,Sneaker News,Nice Kicks,not-a-source'),['Sneaker News','Nice Kicks']);
});
