import assert from 'node:assert/strict';
import test from 'node:test';
import {readListingDescription,formatListingDescription,separateOfficialDelivery} from '../src/lib/structured-listing-description.ts';

const details={colorway:'Night blue',about:'Canvas uppers.',included:'Original box and white laces.',flaws:'Light scuffs.',noLid:true};

test('structured seller listing content round-trips through legacy description',()=>{
  assert.deepEqual(readListingDescription(formatListingDescription(details)),details);
});

test('plain listings and a legacy scan description retain buyer-visible text without invented specs',()=>{
  assert.deepEqual(readListingDescription('Original description.\nSecond line.'),{
    colorway:'',about:'Original description.\nSecond line.',included:'',flaws:'',noLid:false,
  });
  assert.deepEqual(readListingDescription('Colorway: Black/White\nLeather upper.'),{
    colorway:'Black/White',about:'Leather upper.',included:'',flaws:'',noLid:false,
  });
});

test('structured format stays inside the existing storage limit and escapes embedded headings',()=>{
  const formatted=formatListingDescription({
    colorway:'x'.repeat(200),about:'Included in Box:\n'.repeat(90),included:'x'.repeat(400),flaws:'x'.repeat(450),noLid:true,
  });
  assert.ok(formatted.length<=2000);
  assert.ok(readListingDescription(formatted).about.includes('• Included in Box:'));
  assert.equal(readListingDescription(formatted).included.length,320);
});

test('moves the Official delivery estimate out of the description without rewording it',()=>{
  const delivery='Ships from Queens, NY. Estimated U.S. delivery: 1–3 business days.';
  const about='Pre-owned, lightly worn (VNDS).\n\nUS men’s 10.5. '+delivery;
  assert.deepEqual(separateOfficialDelivery(about,true),{
    about:'Pre-owned, lightly worn (VNDS).\n\nUS men’s 10.5.',delivery,
  });
  assert.deepEqual(separateOfficialDelivery(about,false),{about,delivery:null});
});
test('solely supported official estimate is separated; unrelated or unsupported claims stay untouched',()=>{
  const claim='Ships same day and arrives by Friday.';
  assert.deepEqual(separateOfficialDelivery(claim,true),{about:claim,delivery:null});
  const delivery='Ships from Queens, NY. Estimated U.S. delivery: 3 business days.';
  assert.deepEqual(separateOfficialDelivery(delivery,true),{about:'',delivery});
});
