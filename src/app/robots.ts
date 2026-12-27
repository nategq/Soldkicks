import type {MetadataRoute} from 'next';
import {footwearLibraryIndexable,footwearLibraryPath} from '@/lib/footwear-library-rollout';
// Allow crawlers to see authentication responses and noindex headers.
// Private routes are excluded by auth + X-Robots-Tag noindex (src/proxy.ts),
// not by robots.txt, so search engines can read those directives.
export default function robots(): MetadataRoute.Robots {return {rules:{userAgent:'*',allow:'/',disallow:['/api/']},sitemap:['https://soldkicks.com/sitemap.xml',...(footwearLibraryIndexable()?['https://soldkicks.com'+footwearLibraryPath+'/sitemap.xml']:[])]};}
