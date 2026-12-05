// Match the published CLIP preprocessor's image mean before normalization.
// Padding is model input only, never a photo used for comparison or storage.
const clipNeutral=[123,117,104] as const;
export const clipInputSide=224;

export function isWideFrame(width:number,height:number){
  return width>0&&height>0&&Math.max(width,height)/Math.min(width,height)>=1.2;
}

export function padClipFrame(pixels:Uint8Array|Uint8ClampedArray,width:number,height:number,size=clipInputSide){
  if(width<1||height<1||width>size||height>size||pixels.length!==width*height*3)
    throw new Error('Invalid CLIP frame dimensions');
  const square=new Uint8Array(size*size*3);
  for(let offset=0;offset<square.length;offset+=3)square.set(clipNeutral,offset);
  const top=Math.floor((size-height)/2);
  const left=Math.floor((size-width)/2);
  for(let y=0;y<height;y++)
    square.set(pixels.subarray(y*width*3,(y+1)*width*3),((top+y)*size+left)*3);
  return square;
}

export function wideFrameBudget(){
  let used=0;
  let next=0;
  return (now=Date.now())=>{
    if(used>=2||now<next)return false;
    used++;
    next=now+20_000;
    return true;
  };
}
