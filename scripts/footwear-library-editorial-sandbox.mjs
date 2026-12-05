// Emit reviewed static, insert-only SQL; never connects to any database.
import {readFile} from 'node:fs/promises';
const sandbox='uorfkmptxsgwdkezacyc';
if(process.argv[2]!==sandbox||process.argv.length!==3)throw new Error('Supply the exact isolated SoldKicks Sandbox project ID.');
const data=JSON.parse(await readFile(new URL('../data/footwear-library/editorial-seed.json',import.meta.url),'utf8'));
const taxonomy=JSON.parse(await readFile(new URL('../data/footwear-library/sandbox-taxonomy.json',import.meta.url),'utf8'));
const taxonomyValues=Object.entries(taxonomy);
if(taxonomyValues.some(([id,value])=>!/^[0-9A-Z-]{3,32}$/.test(id)||!['dress_shoes','casual','boots','designer','sneakers','other'].includes(value)))throw new Error('Invalid taxonomy manifest.');
const esc=value=>"'"+value.replaceAll("'","''")+"'";
const seen=new Set();
for(const row of data){
 if(!/^[0-9A-Z-]{3,32}$/.test(row.styleCode)||seen.has(row.styleCode)||
   !['dress_shoes','casual','boots','designer'].includes(row.category)||
   !['https://www.allenedmonds.com','https://www.ghbass.com','https://www.clarks.com','https://www.gucci.com'].includes(new URL(row.source).origin)){
   throw new Error('Editorial catalog manifest did not validate.');
 }
 seen.add(row.styleCode);
}
console.log('begin;\n'+data.map(row=>{
 const values=[row.brand,row.model,row.styleCode,row.colorway,row.description];
 return `insert into public.sneaker_catalog(brand,model,style_code,colorway,description,review_status)
 select ${values.map(esc).join(',')},'approved'
 where not exists(select 1 from public.sneaker_catalog where upper(btrim(style_code))=${esc(row.styleCode)})
 on conflict do nothing;
 insert into public.footwear_library_metadata(catalog_id,category,aliases)
 select id,${esc(row.category)},${esc(row.aliases)} from public.sneaker_catalog
 where brand=${esc(row.brand)} and model=${esc(row.model)} and style_code=${esc(row.styleCode)} and review_status='approved'
 on conflict (catalog_id) do nothing;`;
}).join('\n')+
'\nwith verified(style_code,category) as (values '+taxonomyValues.map(values=>'('+values.map(esc).join(',')+')').join(',')+') '+
"insert into public.footwear_library_metadata(catalog_id,category) select c.id,v.category from verified v join public.sneaker_catalog c using(style_code) where c.review_status='approved' on conflict(catalog_id) do nothing;\ncommit;");
