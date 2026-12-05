import {referencePhotoCredit} from '@/lib/reference-photo-credit';
export default function ReferencePhotoCredit({path}:{path:string|null|undefined}){
  const credit=referencePhotoCredit(path);
  if(!credit)return null;
  return <>Photo © {credit.authorUrl
    ?<a className="underline" href={credit.authorUrl} target="_blank" rel="noreferrer">{credit.name}</a>
    :credit.name} ·{' '}
    <a className="underline" href={credit.source} target="_blank" rel="noreferrer">Source</a> ·{' '}
    <a className="underline" href={credit.licenseUrl} target="_blank" rel="noreferrer">{credit.licenseName}</a> · {credit.change}</>;
}
