// DropWatch -> catalog seeding policy (Phase 11 G2 + G8). Pure logic only;
// no database or storage writes happen here.
//
// Permission verification (owner direction 2026-12-26): a photo may enter the
// appearance index only after an admin verifies that its permission covers
// the intended use. DropWatch display rights do NOT imply catalog display or
// derived-embedding rights. Every seeded photo therefore needs an explicit
// attestation whose rights surfaces include both 'catalog_display' and
// 'derived_embedding', plus attribution text when the source requires credit.
// Only admin-uploaded photos (releases.image_path) are candidates; external
// StockX/RSS/SneakerDB URLs are excluded outright. Seeding is insert-only /
// attach-to-existing-pending and never overwrites admin-approved or locked
// records: approved/locked catalog rows are held for manual review, and a
// seeded identity stays 'pending' until the existing explicit approve step.

/** @param {Readonly<Record<string,string|undefined>>} env */
export function smartScanSeedingEnabled(env=process.env){
  return env.SMARTSCAN_CATALOG_SEEDING==='enabled';
}

export const REQUIRED_RIGHTS_SURFACES=['catalog_display','derived_embedding'];

/** @param {unknown} surfaces */
export function rightsSurfacesCoverSeeding(surfaces){
  return Array.isArray(surfaces)&&REQUIRED_RIGHTS_SURFACES.every(surface=>surfaces.includes(surface));
}

/**
 * Validate one admin attestation before a seed write is even attempted.
 * @param {{exactSkuVerified?:boolean,rightsSurfaces?:unknown,attribution?:string|null,
 *          rightsBasis?:string|null,reviewerId?:string|null}} attestation
 * @returns {string[]} human-readable errors; empty means acceptable
 */
export function validateSeedAttestation(attestation){
  const errors=[];
  if(attestation?.exactSkuVerified!==true)
    errors.push('Verify the photo shows the exact style code before seeding.');
  if(!rightsSurfacesCoverSeeding(attestation?.rightsSurfaces))
    errors.push('Photo permission must explicitly cover catalog display and derived embedding; DropWatch display rights alone are not enough.');
  if(!(attestation?.rightsBasis??'').trim())
    errors.push('Record the rights basis (own photo, license, or written permission) for this photo.');
  if(!attestation?.reviewerId)
    errors.push('A reviewing admin is required.');
  return errors;
}

const fold=value=>String(value??'').trim().toLowerCase();
const styleKey=value=>String(value??'').trim().toUpperCase();

/**
 * Split DropWatch releases into seed-eligible candidates and held rows.
 * @param {{
 *  releases:Array<{id:string,brand:string,style_code_sku:string,published?:boolean,
 *    image_path?:string|null,image_url?:string|null,stockx_image_url?:string|null}>,
 *  catalog:Array<{id:string,brand:string,style_code:string,review_status?:string|null,
 *    verified_by_admin?:boolean|null,reference_photo_path?:string|null,embedding_model?:string|null}>,
 *  attestations?:Record<string,{exactSkuVerified?:boolean,rightsSurfaces?:unknown,
 *    rightsBasis?:string|null,attribution?:string|null,reviewerId?:string|null}>,
 * }} input attestations keyed by release id
 * @returns {{eligible:Array<object>,held:Array<{releaseId:string,reason:string}>}}
 */
export function selectSeedCandidates({releases,catalog,attestations={}}){
  const held=[];
  const structural=[];
  for(const release of releases){
    const hold=reason=>held.push({releaseId:release.id,reason});
    if(!release.published){hold('unpublished_release');continue;}
    if(!release.image_path){
      hold(release.image_url||release.stockx_image_url?'external_url_excluded':'no_admin_uploaded_photo');
      continue;
    }
    if(!styleKey(release.style_code_sku)){hold('missing_style_code');continue;}
    const matches=catalog.filter(row=>
      fold(row.brand)===fold(release.brand)&&styleKey(row.style_code)===styleKey(release.style_code_sku));
    if(matches.length>1){hold('ambiguous_catalog_match');continue;}
    const existing=matches[0]??null;
    if(existing?.verified_by_admin){hold('locked_catalog_record');continue;}
    if(existing?.review_status==='approved'){hold('approved_catalog_record');continue;}
    if(existing?.reference_photo_path&&existing?.embedding_model){hold('already_indexed');continue;}
    structural.push({release,existing});
  }
  // More than one candidate photo for the same identity is ambiguous: hold
  // all of them rather than guessing which photo represents the style.
  const byIdentity=new Map();
  for(const item of structural){
    const key=fold(item.release.brand)+'|'+styleKey(item.release.style_code_sku);
    byIdentity.set(key,[...(byIdentity.get(key)??[]),item]);
  }
  const eligible=[];
  for(const group of byIdentity.values()){
    if(group.length>1){
      for(const item of group)held.push({releaseId:item.release.id,reason:'ambiguous_multiple_photos'});
      continue;
    }
    const {release,existing}=group[0];
    const attestation=attestations[release.id];
    if(!attestation){held.push({releaseId:release.id,reason:'awaiting_permission_attestation'});continue;}
    const errors=validateSeedAttestation(attestation);
    if(errors.length){held.push({releaseId:release.id,reason:'permission_not_verified'});continue;}
    eligible.push({
      releaseId:release.id,
      catalogId:existing?.id??null,
      action:existing?'attach_to_pending':'insert_pending',
      brand:release.brand,
      styleCode:styleKey(release.style_code_sku),
      sourceImagePath:release.image_path,
      rightsSurfaces:[...attestation.rightsSurfaces],
      rightsBasis:attestation.rightsBasis.trim(),
      attribution:attestation.attribution?.trim()||null,
      reviewerId:attestation.reviewerId,
    });
  }
  return {eligible,held};
}

// G8 embedding provenance: which preprocessing produced a stored vector.
export const PREPROCESS_VERSIONS={
  center:'clip-q8-center-v1',
  pad:'clip-q8-pad-v1',
  default:'clip-q8-default-v1',
};
/** @param {boolean|'center'|'pad'|'default'} mode */
export function preprocessVersionForMode(mode){
  if(mode==='center')return PREPROCESS_VERSIONS.center;
  if(mode===true||mode==='pad')return PREPROCESS_VERSIONS.pad;
  return PREPROCESS_VERSIONS.default;
}
// Catalog reference photos (main + alternate angles) are indexed with the
// center crop so they match the live label-scan path.
export const CATALOG_REFERENCE_PREPROCESS=PREPROCESS_VERSIONS.center;
/** @param {unknown} declared */
export function catalogPreprocessAccepted(declared){
  return declared===CATALOG_REFERENCE_PREPROCESS;
}

// Seed canary manifest validation (docs/smartscan-seed-canary.md). A canary
// is 1-3 SKUs, rights-confirmed only, reviewed before any seed write, with
// a written rollback note. Validation only: this never seeds, never opens
// a gate, and a SmartScan match identifies the model — it is never an
// authenticity claim, so manifests may not carry one.
const seedPhotoPathPattern=/^(?:catalog|releases)\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:webp|jpg|jpeg|png)$/i;
/** @param {unknown} path */
export function isSafeSeedPhotoPath(path){
  return typeof path==='string'&&seedPhotoPathPattern.test(path)&&!path.includes('..');
}
const seedStyleKey=value=>String(value??'').toUpperCase().replace(/[^A-Z0-9]/g,'');

/**
 * @param {{reviewerId?:string|null,rollbackNote?:string|null,
 *   authenticityClaim?:unknown,
 *   items?:Array<{brand?:string|null,styleCode?:string|null,photoPath?:string|null,
 *     exactSkuVerified?:boolean,rightsSurfaces?:unknown,rightsBasis?:string|null,
 *     attribution?:string|null,reviewerId?:string|null}>}} manifest
 * @returns {{valid:boolean,errors:string[],
 *   held:Array<{styleCode:string|null,reason:string}>}}
 */
export function validateSeedCanaryManifest(manifest){
  const errors=[];
  const held=[];
  const items=Array.isArray(manifest?.items)?manifest.items:[];
  if(items.length<1||items.length>3)
    errors.push('A seed canary covers 1-3 SKUs; got '+items.length+'.');
  if(manifest?.authenticityClaim)
    errors.push('SmartScan identifies the model only; a canary manifest must not claim authenticity.');
  if(!(manifest?.rollbackNote??'').trim()||manifest.rollbackNote.trim().length<10)
    errors.push('Record a rollback note describing how the canary seed is undone.');
  const seenStyles=new Map();
  const seenPhotos=new Map();
  items.forEach((item,index)=>{
    const label='Item '+(index+1)+(item?.styleCode?' ('+item.styleCode+')':'');
    if(!item?.brand?.trim())errors.push(label+': brand is required.');
    if(!seedStyleKey(item?.styleCode))errors.push(label+': exact style code is required.');
    if(!isSafeSeedPhotoPath(item?.photoPath))
      errors.push(label+': photo path must be an admin-uploaded catalog/ or releases/ image path, never an external URL.');
    for(const error of validateSeedAttestation({
      exactSkuVerified:item?.exactSkuVerified,
      rightsSurfaces:item?.rightsSurfaces,
      rightsBasis:item?.rightsBasis,
      attribution:item?.attribution,
      reviewerId:item?.reviewerId??manifest?.reviewerId,
    }))errors.push(label+': '+error);
    const style=seedStyleKey(item?.styleCode);
    if(style){
      if(seenStyles.has(style))held.push({styleCode:item.styleCode,reason:'duplicate_style_code'});
      else seenStyles.set(style,index);
    }
    if(item?.photoPath){
      if(seenPhotos.has(item.photoPath))held.push({styleCode:item?.styleCode??null,reason:'duplicate_photo_path'});
      else seenPhotos.set(item.photoPath,index);
    }
  });
  // Duplicate identities are held for manual review, never guessed; a
  // manifest with held items is not valid to seed from.
  return {valid:errors.length===0&&held.length===0,errors,held};
}
