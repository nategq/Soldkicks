import type {MetadataRoute} from 'next';
export default function sitemap(): MetadataRoute.Sitemap {return ['/','/marketplace','/auctions','/live-rooms','/releases','/faq'].map(path=>({url:'https://soldkicks.com'+path}));}
