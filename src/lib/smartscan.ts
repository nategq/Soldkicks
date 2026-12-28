export type SneakerDetails = {
  brand: string | null;
  model: string | null;
  colorway: string | null;
  styleCode: string | null;
  retailPrice: number | null;
  description: string | null;
};

export type SmartScanResult = SneakerDetails & {source: 'catalog' | 'gemini' | 'label'; embedding?: number[]; referencePhotoUrl?: string; releaseId?: string};

export const scanImageTypes = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const maxScanImageBytes = 2 * 1024 * 1024;
export const styleCodePattern = /^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$/;

// Keep the exact stored code first, then bounded separator variants
// (DD1391-100 / DD1391_100 / "DD1391 100" / dd1391.100 / DD1391100 and
// Puma's printed swatch form). Exact lookup fails closed on collisions.
export {styleCodeAliases as scanStyleAliases} from './smartscan-search.mjs';
