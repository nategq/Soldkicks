import assert from 'node:assert/strict';
import {test} from 'node:test';
import {guidedKidsSize,isListingPhotoSlotRequired,listingBGradePrefix,validateListingBGrade,validateListingPhotoSlots} from '../src/lib/listing-photo-slots.ts';

const cover='seller/cover.webp';
const heel='seller/heel.webp';
const label='seller/label.webp';
const outsole='seller/outsole.webp';
const flaws='seller/flaws.webp';

test('new pairs require cover, heel and label but permit optional sole and detail photos',()=>{
  assert.equal(validateListingPhotoSlots([cover,heel,label],{cover,heel,label},'Deadstock'),null);
  assert.equal(validateListingPhotoSlots([cover,heel,label,outsole,flaws],{cover,heel,label,outsole,flaws},'Deadstock'),null);
  assert.match(validateListingPhotoSlots([cover,heel],{cover,heel},'Deadstock'),/Inside Size Tag & Box Label/);
  assert.equal(isListingPhotoSlotRequired('outsole','Pre-Owned'),false);
});

test('pre-owned and factory-defect pairs require a close-up; ungraded new pairs do not',()=>{
  for (const [condition,detail] of [['Pre-Owned',undefined],['Deadstock','b-grade']]) {
    assert.equal(isListingPhotoSlotRequired('flaws',condition,detail),true);
    assert.match(validateListingPhotoSlots([cover,heel,label],{cover,heel,label},condition,detail),/Close-Up \/ Flaws/);
    assert.equal(validateListingPhotoSlots([cover,heel,label,flaws],{cover,heel,label,flaws},condition,detail),null);
  }
  assert.equal(isListingPhotoSlotRequired('flaws','Deadstock'),false);
});

test('requires cover first and refuses reused or unattached paths',()=>{
  assert.match(validateListingPhotoSlots([heel,cover,label],{cover,heel,label},'Deadstock'),/main cover/);
  assert.match(validateListingPhotoSlots([cover,heel,label],{cover,heel,label:heel},'Deadstock'),/different photo/);
  assert.match(validateListingPhotoSlots([cover,heel,label],{cover,heel,label,outsole},'Deadstock'),/match a photo/);
});

test('GS youth sizes use the existing youth category and never adult or EU labeling',()=>{
  for(const size of [3.5,4,5.5,7])assert.equal(guidedKidsSize('US',size,null),true);
  for(const size of [3,5.3,7.5,NaN])assert.equal(guidedKidsSize('US',size),false);
  assert.equal(guidedKidsSize('EU',5,null),false);
  assert.equal(guidedKidsSize('US',5,'mens'),false);
});

test('B-grade labeling requires an unworn pair and a flaw disclosure beyond the prefix',()=>{
  assert.equal(validateListingBGrade('Deadstock',listingBGradePrefix+' Glue separation on heel.'),true);
  assert.equal(validateListingBGrade('Deadstock',listingBGradePrefix+' ...'),false);
  assert.equal(validateListingBGrade('Deadstock','Glue separation on heel.'),false);
  assert.equal(validateListingBGrade('Pre-Owned',listingBGradePrefix+' Glue separation on heel.'),false);
});
