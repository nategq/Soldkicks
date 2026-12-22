'use client';

import Image from 'next/image';
import {useState,type ReactNode} from 'react';

export default function DropWatchProductImage({src,alt,width,height,className,sizes,alternateSrc,fallback}:{
  src:string|null;alt:string;width:number;height:number;className:string;sizes?:string;alternateSrc?:string|null;fallback:ReactNode;
}){
  const [failed,setFailed]=useState<readonly string[]>([]);
  const image=[src,alternateSrc].find((candidate):candidate is string=>Boolean(candidate)&&!failed.includes(candidate!));
  if(!image)return fallback;
  return <Image unoptimized loading="lazy" src={image} alt={alt} width={width} height={height} className={className} sizes={sizes}
    onError={()=>setFailed(previous=>[...previous,image])} />;
}
