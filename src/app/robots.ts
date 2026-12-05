import type {MetadataRoute} from 'next';
import {footwearLibraryIndexable,footwearLibraryPath} from '@/lib/footwear-library-rollout';
// Allow crawlers to see authentication responses and noindex headers.
export default function robots(): MetadataRoute.Robots {return {rules:{userAgent:'*',allow:'/',disallow:['/api/']},sitemap:['https://soldkicks.com/sitemap.xml',...(footwearLibraryIndexable()?['https://soldkicks.com'+footwearLibraryPath+'/sitemap.xml']:[])]};}
