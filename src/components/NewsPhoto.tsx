'use client';
import Image from 'next/image';
import {useState} from 'react';
export default function NewsPhoto({src}: {src?: string}) {
  const [failed, setFailed] = useState<string>();
  return <Image unoptimized src={src && failed !== src ? src : '/sold-kicks-mark.webp'} alt="" loading="lazy" decoding="async" width={1200} height={840} onError={() => {if (src) setFailed(src);}} className="aspect-[10/7] w-full bg-zinc-100 object-contain" />;
}
