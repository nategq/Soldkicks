'use client';

import Image from 'next/image';
import {useState,type ReactNode} from 'react';

export default function DropWatchProductImage({src,alt,width,height,className,sizes,fallback}:{
  src:string|null;alt:string;width:number;height:number;className:string;sizes?:string;fallback:ReactNode;
}){
  const [failed,setFailed]=useState<string|null>(null);
  if(!src||failed===src)return fallback;
  return <Image unoptimized src={src} alt={alt} width={width} height={height} className={className} sizes={sizes}
    onError={()=>setFailed(src)} />;
}
