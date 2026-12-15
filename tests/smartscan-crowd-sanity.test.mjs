import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {parseCrowdIdentity,passesShoePresence,validateCrowdPhoto} from '../src/lib/smartscan-crowd-sanity.ts';

test('groups normalized brands and punctuation while keeping conflicting identity votes separate',()=>{
  const first=parseCrowdIdentity({brand:' ADIDAS Originals ',model:'Adidas Samba OG',colorway:'Core Black / White',sku:'b75806'});
  const same=parseCrowdIdentity({brand:'adidas',model:'Samba OG  ',colorway:'Core Black — White',sku:'B75806'});
  const conflict=parseCrowdIdentity({brand:'adidas',model:'Gazelle',colorway:'Core Black White',sku:'B75806'});
  assert.equal(first.ok,true);
  assert.equal(first.identity.key,'sku:B75806');
  assert.equal(first.identity.signature,same.identity.signature);
  assert.equal(first.identity.key,conflict.identity.key);
  assert.notEqual(first.identity.signature,conflict.identity.signature);
  assert.match(parseCrowdIdentity({brand:'NB',model:'550',colorway:'White/Green'}).identity.key,/^shoe:new balance\|550\|white green$/);
});

test('rejects placeholder, missing identity, cross-brand family and barcode used as SKU',()=>{
  const valid={brand:'Jordan',model:'Air Jordan 6',colorway:'Oreo',sku:'CT8529-108'};
  for(const edits of [{brand:''},{model:'Some placeholder' ,brand:'Unknown'},{model:'ASDFGG'},{model:'xxxxxx'},
    {brand:'adidas'},{model:'Samba OG'},{sku:'198328687260'},{sku:'select all'},{sku:'--?'}]){
    const result=parseCrowdIdentity({...valid,...edits});
    assert.equal(result.ok,false,JSON.stringify(edits));
    assert.ok(result.error.length);
  }
  assert.ok(parseCrowdIdentity(valid).ok);
  assert.ok(parseCrowdIdentity({brand:'Timberland',model:'6-Inch Premium Waterproof Boot',colorway:'Wheat',sku:'10061'}).ok);
  assert.ok(parseCrowdIdentity({brand:'New Balance',model:'550',colorway:'White Green',sku:'BB550WT1'}).ok);
  assert.equal(parseCrowdIdentity({brand:'Nike',model:'Dunk Low',colorway:''}).ok,false);
});

test('footwear presence is conservative: rejects uncertain runners and unrelated image classes',()=>{
  assert.equal(passesShoePresence([{label:'running shoe, athletic shoe',score:.51}]),true);
  assert.equal(passesShoePresence([{label:'cowboy boot',score:.25}]),true);
  assert.equal(passesShoePresence([{label:'minivan',score:.8},{label:'running shoe',score:.13}]),false);
  assert.equal(passesShoePresence([{label:'wallet, billfold',score:.7}]),false);
  assert.equal(passesShoePresence([{label:'running shoe',score:.03}]),false);
  assert.equal(passesShoePresence([]),false);
});

const vector=Array.from({length:512},(_,i)=>Math.sin(i)*.2);
const pixels=Buffer.alloc(192*192);
for(let i=0;i<pixels.length;i++)pixels[i]=(Math.floor(i/192/8)+Math.floor(i%192/8))%2?200:60;
const frame=await sharp(pixels,{raw:{width:192,height:192,channels:1}}).toColourspace('srgb').withMetadata({orientation:1}).jpeg().toBuffer();
const photo=new File([frame],'camera.jpg',{type:'image/jpeg'});
const detected=async()=>[{label:'running shoe',score:.78}];

test('decodes image, checks vector/blur before classifier, strips metadata and rejects non-shoe pixels',async()=>{
  const flat=await sharp({create:{width:192,height:192,channels:3,background:'#777'}}).jpeg().toBuffer();
  let calls=0;
  const never=async()=>{calls++;return[];};
  assert.equal((await validateCrowdPhoto(photo,Array(512).fill(0),never)).ok,false);
  assert.equal((await validateCrowdPhoto(photo,Array(512).fill(1),never)).ok,false);
  assert.equal((await validateCrowdPhoto(new File([flat],'blur.jpg',{type:'image/jpeg'}),vector,never)).ok,false);
  assert.equal(calls,0);
  assert.match((await validateCrowdPhoto(photo,vector,async()=>[{label:'paper towel',score:.87}])).error,/shoe was not detected/);
  const accepted=await validateCrowdPhoto(photo,vector,detected);
  assert.equal(accepted.ok,true);
  assert.equal((await sharp(accepted.bytes).metadata()).exif,undefined);
  assert.ok(Math.abs(Math.hypot(...accepted.vector)-1)<1e-9);
});

test('classifier failures never fall back to accepting an unvalidated frame',async()=>{
  const rejected=await validateCrowdPhoto(photo,vector,async()=>{throw Error('no model');});
  assert.equal(rejected.ok,false);
  assert.match(rejected.error,/temporarily unavailable/);
});
