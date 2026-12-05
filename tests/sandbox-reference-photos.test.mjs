import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {approvedScanReference} from '../src/app/scan/reference-photo.ts';
import {footwearLibraryReferenceUrl} from '../src/lib/footwear-library-filters.ts';

const publicRoot=new URL('../public/catalog/references/',import.meta.url);
const scope='https://uorfkmptxsgwdkezacyc.supabase.co';
const production='https://aloahvgxogdhyflipppr.supabase.co';
const manifest=JSON.parse(readFileSync(new URL('../data/footwear-library/reference-photos-20261205.json',import.meta.url)));
test('new Sandbox photo bytes match pinned genuine credited references',()=>{
 const credits=readFileSync(new URL('CREDITS.txt',publicRoot),'utf8');
 for(const item of manifest){
  const file='ref-'+item.prepared_file;
  assert.equal(createHash('sha256').update(readFileSync(new URL(file,publicRoot))).digest('hex'),item.prepared_sha256);
  assert.ok(credits.includes(file)&&credits.includes(item.credit)&&credits.includes(item.source_url)&&credits.includes(item.license_url));
 }
});
test('both photo views share the same exact Sandbox-only asset allowlist',()=>{
 const filename='ref-DD1391-101.jpg', relative='catalog/'+filename;
 const remote=scope+'/storage/v1/object/public/sneaker-photos/'+relative;
 assert.equal(approvedScanReference({source:'catalog',referencePhotoUrl:remote},scope),'/catalog/references/'+filename);
 assert.equal(footwearLibraryReferenceUrl(relative,scope),'/catalog/references/'+filename);
 assert.equal(footwearLibraryReferenceUrl(relative,production),remote.replace(scope,production));
 assert.equal(approvedScanReference({source:'gemini',referencePhotoUrl:remote},scope),undefined);
 assert.equal(approvedScanReference({source:'catalog',referencePhotoUrl:remote+'?inject=value'},scope),undefined);
 assert.equal(footwearLibraryReferenceUrl('catalog/../'+filename,scope),undefined);
});
