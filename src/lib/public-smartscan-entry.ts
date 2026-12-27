import type {admin} from './server';
import {safeReferencePath} from './public-smartscan';

export const scanCatalogFields='id,brand,model,colorway,style_code,retail_price_cents,description,reference_photo_path,footwear_category,release_date';
export type Entry={id:string;brand:string;model:string;colorway:string|null;style_code:string;retail_price_cents:number|null;description:string|null;reference_photo_path:string|null;footwear_category?:string|null;release_date?:string|null};

export const showScanEntry=(client:ReturnType<typeof admin>,row:Entry)=>({id:row.id,brand:row.brand,model:row.model,colorway:row.colorway,styleCode:/^SKG-[a-f0-9]{32}$/i.test(row.style_code)?null:row.style_code,
    retailPrice:row.retail_price_cents===null?null:row.retail_price_cents/100,description:row.description?.slice(0,360)??null,
    // Category/release date only when the catalog record carries them
    // (taxonomy RC); never guessed. Select list expands after RC applied.
    category:row.footwear_category??null,releaseDate:row.release_date??null,
    source:'catalog' as const,...(safeReferencePath(row.reference_photo_path)?
      {referencePhotoUrl:client.storage.from('sneaker-photos').getPublicUrl(row.reference_photo_path).data.publicUrl}:{})});
