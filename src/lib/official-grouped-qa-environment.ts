import {isolatedOfficialVariantQa} from './official-variant-qa-environment';

export const officialGroupedQaFlow='soldkicks_official_grouped_sandbox_v1';
export const officialGroupedQaPath='/official-grouped-sandbox';
export const officialGroupedQaApi='official-grouped-sandbox';
export function isolatedOfficialGroupedQa(env:Readonly<Record<string,string|undefined>>,origin:string){
  return env.OFFICIAL_GROUPED_SANDBOX==='enabled'?isolatedOfficialVariantQa(env,origin):null;
}
