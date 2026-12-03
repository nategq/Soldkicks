const maxBytes=4*1024*1024;
const mimeTypes=['image/jpeg','image/png','image/webp'] as const;
type ImageMime=typeof mimeTypes[number];

export function detectDropPhoto(bytes:Uint8Array):ImageMime|null{
  if(bytes.length<12)return null;
  if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if([137,80,78,71,13,10,26,10].every((value,i)=>bytes[i]===value))return 'image/png';
  const string=(start:number)=>String.fromCharCode(...bytes.subarray(start,start+4));
  return string(0)==='RIFF'&&string(8)==='WEBP'?'image/webp':null;
}

export async function readDropPhoto(source:string){
  const response=await fetch(source,{
    headers:{Accept:'image/webp, image/jpeg, image/png'},redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(4500),
  });
  const declared=response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if(!response.ok||!mimeTypes.some(mime=>mime===declared)||Number(response.headers.get('content-length'))>maxBytes){
    await response.body?.cancel();
    return null;
  }
  const reader=response.body?.getReader();
  if(!reader)return null;
  const chunks:Uint8Array[]=[];
  let length=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    length+=value.byteLength;
    if(length>maxBytes){
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const data=new Uint8Array(length);
  let offset=0;
  for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.byteLength;}
  const mime=detectDropPhoto(data);
  return mime&&mime===declared?{data,mime}:null;
}
