import type {MetadataRoute} from 'next';
import {footwearLibraryIndexable,footwearLibraryPath} from '@/lib/footwear-library-rollout';
export default function sitemap(): MetadataRoute.Sitemap {return ['/','/marketplace','/auctions','/auction-rules','/live-rooms','/releases','/scan','/signup','/faq','/about','/seller-guide',...(footwearLibraryIndexable()?[footwearLibraryPath]:[])].map(path=>({url:'https://soldkicks.com'+path}));}
