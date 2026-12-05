import {footwearLibraryEnabled,footwearLibraryIndexable,footwearLibraryPath} from '@/lib/footwear-library-rollout';

export const dynamic='force-dynamic';
const sitemapRoot='https://soldkicks.com'+footwearLibraryPath+'/sitemap.xml';

export function GET(){
  if(!footwearLibraryEnabled()||!footwearLibraryIndexable())return new Response(null,{status:404});
  const partitions=Array.from({length:256},(_,i)=>i.toString(16).padStart(2,'0'));
  const entries=partitions.map(prefix=>'<sitemap><loc>'+sitemapRoot+'/'+prefix+'</loc></sitemap>').join('');
  return new Response('<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+entries+'</sitemapindex>',
    {headers:{'content-type':'application/xml; charset=utf-8','cache-control':'public, max-age=3600'}});
}
