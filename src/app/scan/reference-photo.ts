import {sandboxReferenceAsset} from '../../lib/sandbox-reference-asset.mjs';

export function approvedScanReference(match?:{source:string;referencePhotoUrl?:string},storageUrl?:string){
  if(match?.source!=='catalog'||!match.referencePhotoUrl||!storageUrl)return;
  try{
    const url=new URL(match.referencePhotoUrl);
    const storageOrigin=new URL(storageUrl).origin;
    if(url.origin!==storageOrigin||url.protocol!=='https:'||url.username||url.password||url.search||url.hash)return;
    const path='/storage/v1/object/public/sneaker-photos/catalog/';
    const filename=url.pathname.slice(path.length);
    if(url.pathname.startsWith(path)&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}\.(?:webp|jpg|jpeg|png)$/i.test(filename))
      return sandboxReferenceAsset(filename,storageOrigin)??url.href;
  }catch{/* Show the unavailable state instead of loading an unrelated image. */}
}

