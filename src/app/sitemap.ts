import type {MetadataRoute} from 'next';
export default function sitemap(): MetadataRoute.Sitemap {return ['/','/marketplace','/auctions','/live-rooms','/releases','/faq','/about','/seller-guide'].map(path=>({url:'https://soldkicks.com'+path}));}
