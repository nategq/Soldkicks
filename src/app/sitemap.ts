import type {MetadataRoute} from 'next';
import {calendarBrands} from '@/lib/dropwatch-calendar';
import {footwearLibraryIndexable,footwearLibraryPath} from '@/lib/footwear-library-rollout';

// Public, indexable pages only. Private/account/admin/sandbox routes stay out
// and keep their noindex/auth protections; the Footwear Library joins only
// when its indexing gate is enabled.
const publicPaths=[
  '/','/marketplace','/auctions','/auction-rules','/live-rooms','/releases',
  ...calendarBrands.map(brand=>'/releases/'+brand.slug),
  '/scan','/signup','/faq','/about','/seller-guide','/seller-tools','/members',
  '/get-app','/contact','/authenticity','/buyer-protection',
  '/community-guidelines','/policies','/privacy','/terms','/seller-agreement',
];

export default function sitemap(): MetadataRoute.Sitemap {
  return [...publicPaths,...(footwearLibraryIndexable()?[footwearLibraryPath]:[])]
    .map(path=>({url:'https://soldkicks.com'+path}));
}
