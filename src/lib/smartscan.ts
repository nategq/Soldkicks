import type {ListingFootwearCategory} from './listing-footwear-category';

export type SneakerDetails = {
  brand: string | null;
  model: string | null;
  colorway: string | null;
  styleCode: string | null;
  retailPrice: number | null;
  description: string | null;
  footwearCategory?: ListingFootwearCategory|null;
};

export type SmartScanResult = SneakerDetails & {source: 'catalog' | 'gemini' | 'label'; embedding?: number[]; referencePhotoUrl?: string; releaseId?: string};

export const scanImageTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const maxScanImageBytes = 2 * 1024 * 1024;
export const styleCodePattern = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/;
