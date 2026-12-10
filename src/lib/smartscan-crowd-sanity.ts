// Server-only validation for catalog writes. It never changes the scanner/capture path.
import sharp from 'sharp';

export type CrowdIdentity={brand:string;model:string;colorway:string;sku:string|null;key:string;signature:string};
type Invalid={ok:false;error:string};
const invalid=(error:string):Invalid=>({ok:false,error});
const strip=(value:string)=>value.normalize('NFKD').replace(/\p{M}+/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim().replace(/\s+/g,' ');
const compact=(value:string)=>strip(value).replaceAll(' ','');
const names:Record<string,string>={
  'nike':'Nike','nike sportswear':'Nike','jordan':'Jordan','air jordan':'Jordan','jordan brand':'Jordan',
  'adidas':'adidas','adidas originals':'adidas','adidas performance':'adidas','yeezy':'Yeezy','adidas yeezy':'Yeezy',
  'new balance':'New Balance','nb':'New Balance','asics':'ASICS','asics sportstyle':'ASICS',
  'under armour':'Under Armour','under armor':'Under Armour','ua':'Under Armour','vans':'Vans','converse':'Converse',
  'puma':'PUMA','reebok':'Reebok','saucony':'Saucony','brooks':'Brooks','hoka':'HOKA','hoka one one':'HOKA',
  'on running':'On','on':'On','merrell':'Merrell','timberland':'Timberland','skechers':'Skechers','salomon':'Salomon',
  'mizuno':'Mizuno','crocs':'Crocs','blundstone':'Blundstone','dr martens':'Dr. Martens',
};
const visible=(value:unknown)=>typeof value==='string'?value.normalize('NFKC').trim().replace(/\s+/g,' '):'';
const placeholder=/^(?:n a|na|none|null|unknown|undefined|other|misc|test(?:ing)?\d*|fake|asdf\w*|qwert\w*|lorem ipsum|brand|model|sneaker(?:s)?|shoe(?:s)?|item)$/i;
function humanIdentity(value:string,allowNumeric=false){
  const normalized=strip(value), letters=normalized.replace(/[^\p{L}]/gu,'');
  if(normalized.length<2||placeholder.test(normalized)||/^(.)\1+$/u.test(compact(value)))return false;
  if(!/^[\p{L}\p{M}\p{N} .&+'’–—()\/-]+$/u.test(value))return false;
  if(/[bcdfghjklmnpqrstvwxyz]{6,}/i.test(letters)&&!/\s/.test(normalized)&&/^[a-z]+$/i.test(normalized))return false;
  return /\p{L}/u.test(normalized)||allowNumeric&&/^\d{3,5}$/.test(normalized);
}
const families:Array<[RegExp,string[]]>=[
  [/\b(?:air jordan|jordan \d+)\b/i,['Jordan','Nike']],
  [/\b(?:air force (?:1|one)|air max|dunk(?: low| high)?|pegasus|cortez|vapormax|foamposite)\b/i,['Nike']],
  [/\b(?:ultra ?boost|samba(?: og)?|gazelle(?: indoor)?|stan smith|spiritain|lightblaze|adidas superstar)\b/i,['adidas']],
  [/\b(?:yeezy|boost (?:350|700)|foam runner)\b/i,['adidas','Yeezy']],
  [/\b(?:fresh foam|made in usa (?:990|993)|hierro|fuelcell)\b/i,['New Balance']],
  [/\b(?:gel kayano|gel nimbus|gel lyte|gel 1130|novablast|metaspeed)\b/i,['ASICS']],
  [/\b(?:chuck taylor|chuck 70|one star)\b/i,['Converse']],
  [/\b(?:old skool|sk8 hi|knu skool)\b/i,['Vans']],
  [/\b(?:instapump fury|club c 85|question mid)\b/i,['Reebok']],
];
const markers:Array<[RegExp,string[]]>=[
  [/\bnike\b/i,['Nike','Jordan']], [/\badidas\b/i,['adidas','Yeezy']],
  [/\bnew balance\b/i,['New Balance']], [/\basics\b/i,['ASICS']], [/\breebok\b/i,['Reebok']],
  [/\bunder armour\b/i,['Under Armour']], [/\bconverse\b/i,['Converse']],
  [/\bsaucony\b/i,['Saucony']], [/\bskechers\b/i,['Skechers']], [/\bpuma\b/i,['PUMA']],
  [/\btimberland\b/i,['Timberland']],
];
const collab=/\b(?:collab|collaboration|in collaboration with)\b/i;
export function parseCrowdIdentity(input:{brand:unknown;model:unknown;colorway:unknown;sku?:unknown}):{ok:true;identity:CrowdIdentity}|Invalid{
  const brand=names[strip(visible(input.brand))]??visible(input.brand);
  const model=visible(input.model);
  const colorway=visible(input.colorway);
  if(brand.length>64||!humanIdentity(brand))return invalid('Enter the sneaker’s actual brand, as shown on the shoe or label.');
  if(model.length>100||!humanIdentity(model,true)||strip(model)===strip(brand))
    return invalid('Enter the actual model, not the brand alone or a placeholder.');
  if(colorway.length>150||!humanIdentity(colorway,true))
    return invalid('Enter the colorway as printed or describe the shoe’s real colors.');
  const normalizedModel=strip(model);
  const explicit=markers.filter(([pattern])=>pattern.test(normalizedModel));
  const multiBrandCollab=explicit.length>1&&collab.test(normalizedModel)&&explicit.some(([,accepted])=>accepted.includes(brand));
  if(families.some(([pattern,accepted])=>pattern.test(normalizedModel)&&!accepted.includes(brand))||
    (!multiBrandCollab&&explicit.some(([,accepted])=>!accepted.includes(brand))))
    return invalid('The entered model belongs to a different brand. Check the exact name on the shoe or box.');
  const text=visible(input.sku);
  const sku=text?text.toUpperCase():null;
  if(input.sku!=null&&typeof input.sku!=='string')return invalid('Enter the printed footwear SKU, or leave it blank.');
  if(sku&&(!/^(?=.{4,36}$)(?=.*[0-9])[A-Z0-9]{2,24}(?:[-_][A-Z0-9]{1,16}){0,2}$/.test(sku)
    ||/^(?:\d{8}|\d{12,14})$/.test(sku)||/^(?:0+|1+)$/.test(sku)))
    return invalid('Enter a footwear style code such as DZ5485-612 or KJ3051, not a barcode; leave it blank if unknown.');
  const brandKey=strip(brand);
  const modelKey=normalizedModel.startsWith(brandKey+' ')?normalizedModel.slice(brandKey.length+1):normalizedModel;
  const signature=[brandKey,modelKey,strip(colorway)].join('|');
  return {ok:true,identity:{brand,model,colorway,sku,key:sku?'sku:'+sku.replace(/[-_]/g,''):'shoe:'+signature,signature}};
}

const modelName='onnx-community/mobilenet_v2_1.0_224';
const modelVersion='c5903ea5f5bb219f02c85a778af0fedf14f502d8';
const footwear=/\b(?:running shoe|athletic shoe|sneaker|loafer|clog|sandal|cowboy boot|hip boot)\b/i;
type Prediction={label:string;score:number};
type ShoeDetector=(bytes:Buffer)=>Promise<Prediction[]>;
let detector:Promise<ShoeDetector>|undefined;
let retryAfter=0;

async function detectShoes(bytes:Buffer){
  if(!detector&&Date.now()>=retryAfter){
    detector=(async()=>{
      const {pipeline,RawImage}=await import('@huggingface/transformers');
      // This downloads only pinned Apache-2.0-derived weights/config. The image is
      // classified locally inside this SoldKicks function, never sent to the model host.
      const classify=await pipeline('image-classification',modelName,{revision:modelVersion,dtype:'fp32',device:'cpu',cache_dir:'/tmp/soldkicks-crowd-model',
        session_options:{intraOpNumThreads:1,interOpNumThreads:1}});
      return async(data:Buffer)=>classify(await RawImage.fromBlob(new Blob([new Uint8Array(data)],{type:'image/jpeg'})),{top_k:3}) as Promise<Prediction[]>;
    })().catch(error=>{retryAfter=Date.now()+60_000;detector=undefined;throw error;});
  }
  if(!detector)throw new Error('Shoe detector unavailable');
  return (await detector)(bytes);
}
export function passesShoePresence(predictions:readonly Prediction[]){
  const best=predictions[0];
  if(!best||!Number.isFinite(best.score))return false;
  // Reject uncertainty and off-topic photos. This is only footwear presence,
  // not model verification, counterfeit detection or an identity check.
  return predictions.slice(0,3).some(row=>footwear.test(row.label)&&
    Number.isFinite(row.score)&&row.score>=.12&&row.score>=best.score*.6);
}
function budget<T>(promise:Promise<T>,ms:number):Promise<T>{
  return new Promise<T>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Shoe check timed out')),ms);
    promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
  });
}
function quality(gray:Buffer,width:number,height:number){
  let sum=0,square=0,lum=0,count=0,min=255,max=0;
  for(let i=0;i<gray.length;i++){
    const value=gray[i];
    lum+=value;min=Math.min(min,value);max=Math.max(max,value);
    const x=i%width,y=Math.floor(i/width);
    if(!x||x===width-1||!y||y===height-1)continue;
    const laplace=4*value-gray[i-1]-gray[i+1]-gray[i-width]-gray[i+width];
    sum+=laplace;square+=laplace*laplace;count++;
  }
  return {mean:lum/gray.length,contrast:max-min,sharpness:count?square/count-(sum/count)**2:0};
}
export async function validateCrowdPhoto(photo:unknown,rawVector:unknown,detect:ShoeDetector=detectShoes):
Promise<{ok:true;bytes:Buffer;vector:number[]}|Invalid>{
  if(!Array.isArray(rawVector)||rawVector.length!==512||
    !rawVector.every(value=>typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=100))
    return invalid('The visual reference is not ready. Rescan the shoe and try again.');
  const norm=Math.hypot(...rawVector);
  if(norm<.00001||rawVector.filter(value=>Math.abs(value)/norm>.0005).length<128||
    Math.max(...rawVector)-Math.min(...rawVector)<norm*.001)
    return invalid('The visual reference could not be verified. Rescan the shoe in good light.');
  if(!(photo instanceof File)||photo.type!=='image/jpeg'||photo.size<32||photo.size>750_000)
    return invalid('Use a clear JPEG frame from the SmartScan camera.');
  let bytes:Buffer;
  try{
    const image=sharp(Buffer.from(await photo.arrayBuffer()),{limitInputPixels:1_100_000,failOn:'error'});
    const metadata=await image.metadata();
    if(metadata.format!=='jpeg'||(metadata.width??0)<128||(metadata.height??0)<128)
      return invalid('The captured frame is too small or unreadable. Move closer to the shoe and rescan.');
    const sample=await image.clone().rotate().resize(128,128,{fit:'inside'}).grayscale()
      .raw().toBuffer({resolveWithObject:true});
    const {mean,contrast,sharpness}=quality(sample.data,sample.info.width,sample.info.height);
    if(mean<20||mean>238||contrast<32||sharpness<32)
      return invalid('The photo is too dark, bright, or blurry. Retake a clear side view of the shoe.');
    bytes=await image.rotate().resize(1024,1024,{fit:'inside',withoutEnlargement:true}).jpeg({quality:84}).toBuffer();
  }catch{return invalid('Could not read the captured photo. Rescan the shoe.');}
  try{
    if(!passesShoePresence(await budget(detect(bytes),12_000)))
      return invalid('A shoe was not detected clearly. Retake with one unobstructed side view and a simple background.');
  }catch{return invalid('The shoe check is temporarily unavailable. Try again; nothing was saved.');}
  return {ok:true,bytes,vector:rawVector.map(value=>value/norm)};
}
