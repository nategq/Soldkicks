export type ListingDescription = {colorway:string;about:string;included:string;flaws:string;noLid:boolean};
const labels={colorway:'Official Colorway',about:'About This Pair',included:'Included in Box',flaws:'Flaw Notes'} as const;
export const descriptionLimits={colorway:120,about:1000,included:320,flaws:400} as const;
const sections=Object.keys(labels) as (keyof typeof labels)[];
const headings=new Map<string,keyof typeof labels>(sections.map(key=>[labels[key]+':',key]));

export function formatListingDescription(details:ListingDescription) {
  const text=sections.flatMap(key=>{
    const value=details[key].trim().slice(0,descriptionLimits[key]).trim()
      .split('\n').map(line=>headings.has(line.trim())||line.trim()==='Missing Box Lid: Yes'?'• '+line:line).join('\n').slice(0,descriptionLimits[key]);
    return value?[labels[key]+':\n'+value]:[];
  });
  if(details.noLid)text.push('Missing Box Lid: Yes');
  return text.join('\n\n');
}

export function readListingDescription(input:string|null|undefined):ListingDescription {
  const result:ListingDescription={colorway:'',about:'',included:'',flaws:'',noLid:false};
  let section:keyof typeof labels='about';
  for(const line of (input??'').split(/\r?\n/)){
    const heading=headings.get(line.trim());
    if(heading){section=heading;continue;}
    if(line.trim()==='Missing Box Lid: Yes'){result.noLid=true;continue;}
    const legacyColorway=!result.colorway&&line.match(/^Colorway:\s+(.+)$/i);
    if(legacyColorway){result.colorway=legacyColorway[1].trim();continue;}
    result[section]+=(result[section]?'\n':'')+line;
  }
  for(const key of sections)result[key]=result[key].trim();
  return result;
}
