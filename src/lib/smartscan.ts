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

// Keep the exact stored code first, while allowing Puma's printed swatch separator.
export function scanStyleAliases(value:string){
  const alternate=value.replace(/^(\d{6})[-_](\d{2})$/,(_,part,swatch)=>
    part+(value.includes('_')?'-':'_')+swatch);
  return [...new Set([value,alternate])];
}
