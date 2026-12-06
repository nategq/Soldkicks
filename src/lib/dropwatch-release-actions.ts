export type ReleaseActionIdentity={id:string;brand:string;model_name:string;style_code_sku:string; colorway:string|null};

export function releaseActionLinks(drop:ReleaseActionIdentity){
  const detail='/releases/'+encodeURIComponent(drop.id);
  const search=drop.style_code_sku.trim()||[drop.brand.trim(),drop.model_name.trim()].filter(Boolean).join(' ');
  return {
    detail,
    nearby:detail+'#where-to-buy',
    marketplace:'/marketplace?'+new URLSearchParams({tab:'sneakers',q:search.slice(0,100)}),
    alerts:detail+'#drop-alerts',
    sell:'/sell/post?'+new URLSearchParams({release:drop.id}),
  };
}

export function listingMatchFromRelease(drop:ReleaseActionIdentity){
  return {brand:drop.brand,model:drop.model_name,styleCode:drop.style_code_sku,colorway:drop.colorway,
    description:null,retailPrice:null};
}
