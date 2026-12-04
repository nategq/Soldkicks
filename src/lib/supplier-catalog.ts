import {z} from 'zod';

const printable=(value:string)=>!Array.from(value).some(c=>{const n=c.charCodeAt(0);return n<32||n===127;});
export const supplierScopes=z.enum(['official','seller']);
export const supplierProviders=z.enum(['csv','webhook','printful','cj']);
export type SupplierScope=z.infer<typeof supplierScopes>;
export type SupplierProvider=z.infer<typeof supplierProviders>;
export const supplierName=z.string().trim().min(1).max(120).refine(printable);
const clean=(max:number)=>z.string().trim().min(1).max(max).refine(printable);
const category=z.enum(['sneakers','streetwear']);
export function photoUrl(value:string){
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&url.hostname.includes('.') && !url.username&&!url.password&&!url.port
      &&!/^\d[\d.]*$/.test(url.hostname)&&!url.hostname.startsWith('[')
      && !/\.(?:localhost|local|internal|test|invalid|example)$/i.test(url.hostname)
      && !url.hash && [...url.searchParams].every(([key,parameter])=>
        /^(?:w|h|width|height|fit|format|fm|quality|q|v)$/i.test(key)&&/^[A-Za-z0-9_-]{1,24}$/.test(parameter));
  }catch{return false;}
}
export function normalizeSupplierSize(value:string,kind:'sneakers'|'streetwear'){
  const size=value.trim().replace(/\s+/g,' ');
  if(kind==='streetwear')return size;
  const match=/^(US|EU) ?(\d{1,2}(?:\.5)?)$/i.exec(size);
  if(!match)return '';
  const system=match[1].toUpperCase();
  const amount=Number(match[2]);
  if(system==='US'&&(amount<4||amount>16)||system==='EU'&&(amount<36||amount>51))return '';
  return system+' '+amount;
}
export const supplierVariant=z.object({
  source_id:clean(100),title:clean(100),brand:clean(64),category,
  sku:clean(64).regex(/^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/),
  size:clean(32),photos:z.array(z.string().trim().max(750).refine(photoUrl)).min(1).max(8),
  cost_cents:z.number().int().min(1).max(1000000),
  retail_cents:z.number().int().min(500).max(1000000),
  shipping_cents:z.number().int().min(0).max(1000000),
  shipping_min_days:z.number().int().min(1).max(30),
  shipping_max_days:z.number().int().min(1).max(30),
  stock:z.number().int().min(0).max(10000).nullable().optional(),
}).strict().refine(v=>v.shipping_min_days<=v.shipping_max_days,'Invalid shipping window')
  .refine(v=>Boolean(normalizeSupplierSize(v.size,v.category)),'Sneaker sizes must be explicitly US or EU')
  .transform(v=>({...v,size:normalizeSupplierSize(v.size,v.category),stock:v.stock??null}));
export type SupplierVariant=z.output<typeof supplierVariant>;
export const supplierVariants=z.array(supplierVariant).min(1).max(100)
  .refine(rows=>new Set(rows.map(row=>row.source_id)).size===rows.length,'Duplicate source IDs in this catalog');

export function moneyCents(value:unknown){
  if(typeof value!=='number'&&typeof value!=='string')return NaN;
  const text=String(value).trim();
  if(!/^\d{1,5}(?:\.\d{1,4})?$/.test(text))return NaN;
  const [whole,fraction='']=text.split('.');
  const decimal=fraction.padEnd(3,'0');
  return Number(whole)*100+Number(decimal.slice(0,2))+(Number(decimal[2])>=5?1:0);
}

export function splitSupplierCSV(input:string) {
  if(input.length>175000)throw new Error('CSV limit is 175 KB.');
  const result:string[][]=[];
  let row:string[]=[];
  let field='';
  let quoted=false;
  let closed=false;
  let started=false;
  const push=()=>{row.push(field.trim());field='';closed=false;started=false;};
  const finish=()=>{push();if(row.some(Boolean))result.push(row);row=[];};
  const source=input.replace(/^\uFEFF/,'');
  for(let i=0;i<source.length;i++){
    const word=source[i];
    if(quoted){
      if(word==='"'){
        if(source[i+1]==='"'){field+='"';i++;}
        else{quoted=false;closed=true;}
      }else field+=word;
    }else if(word===','||word==='\r'||word==='\n'){
      if(word===',')push();
      else{if(word==='\r'&&source[i+1]==='\n')i++;finish();}
    }else if(word==='"'&&!started&&!closed){
      quoted=true;started=true;
    }else if(!closed&&word!=='"'){
      started=true;field+=word;
    }else if(!(closed&&word===' ')){throw new Error('Malformed quoted CSV field.');}
  }
  if(quoted)throw new Error('Unclosed CSV field.');
  finish();
  return result;
}

export function parseSupplierCSV(input:string){
  const [header,...rows]=splitSupplierCSV(input);
  const required=['title','category','brand','sku','size','photos','cost','retail','shipping','shipping_min_days','shipping_max_days'];
  if(!header||new Set(header).size!==header.length||required.some(field=>!header.includes(field))
      || !rows.length||rows.length>100)throw new Error('CSV requires the listed headers and 1 to 100 variants.');
  const mapped=rows.map((row,index)=>{
    const columns=Object.fromEntries(header.map((key,i)=>[key,row[i]??'']));
    const data=supplierVariant.safeParse({
      source_id:columns.source_id||columns.sku+' / '+columns.size,
      title:columns.title,brand:columns.brand,category:columns.category,
      sku:columns.sku,size:columns.size,photos:columns.photos.split('|').filter(Boolean),
      cost_cents:moneyCents(columns.cost),retail_cents:moneyCents(columns.retail),shipping_cents:moneyCents(columns.shipping),
      shipping_min_days:Number(columns.shipping_min_days),shipping_max_days:Number(columns.shipping_max_days),
      stock:columns.stock?Number(columns.stock):null,
    });
    if(!data.success||row.length!==header.length)throw new Error('Review the product data on CSV row '+(index+2)+'.');
    return data.data;
  });
  return supplierVariants.parse(mapped);
}
