import approved from '../../data/footwear-library/reference-photos-20261205.json';
type Credit={name:string;authorUrl?:string;source:string;licenseName:string;licenseUrl:string;change:string};
const existing:Record<string,string>={
  'BLUNDSTONE-990-0-shoe.jpg':'Blundstone_BL_990.jpg',
  'THOROGOOD-804-4200-0-shoe.jpg':'Thorogood_american_heritage_804_4200_work_boots.jpg',
};
export function referencePhotoCredit(path:string|null|undefined):Credit|null{
  const name=path?.split('/').at(-1);
  if(!name)return null;
  if(Object.hasOwn(existing,name))return {name:'Victor Adrian',authorUrl:'https://bestformyfeet.com/',source:'https://commons.wikimedia.org/wiki/File:'+existing[name],
    licenseName:'CC BY 3.0',licenseUrl:'https://creativecommons.org/licenses/by/3.0/',change:'Cropped'};
  const photo=approved.find(item=>name==='ref-'+item.prepared_file);
  return photo?{name:photo.credit,source:photo.source_url,licenseName:photo.license,licenseUrl:photo.license_url,change:'Resized; metadata removed'}:null;
}
