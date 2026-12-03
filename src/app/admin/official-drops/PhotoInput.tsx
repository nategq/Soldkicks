'use client';

import {useState} from 'react';
import {browserDb} from '@/lib/browser';
import {listingPhotoCount} from '@/lib/listing-photos';

export default function PhotoInput({userId,existing}:{userId:string;existing:boolean}){
  const [paths,setPaths]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  async function upload(files:File[]){
    const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp'};
    if(!files.length) return;
    if(files.length>listingPhotoCount.max || files.some(file=>!extensions[file.type]||file.size>8388608)){
      setNotice('Choose up to 8 JPG, PNG, or WebP photos, each at most 8 MB.');
      return;
    }
    setBusy(true);
    setNotice('');
    try{
      const storage=browserDb().storage.from('sneaker-photos');
      const uploaded=[];
      for(const file of files){
        const path=userId+'/'+crypto.randomUUID()+'.'+extensions[file.type];
        const {error}=await storage.upload(path,file,{contentType:file.type,upsert:false});
        if(error) throw error;
        uploaded.push(path);
      }
      setPaths(uploaded);
      setNotice(uploaded.length+' photos uploaded.');
    }catch{
      setNotice('Photo upload failed. Try again.');
    }finally{
      setBusy(false);
    }
  }
  return <div className="space-y-2">
    <label>{existing?'Replace listing photos':'Listing photos'}
      <input type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={busy}
        onChange={event=>void upload(Array.from(event.target.files??[]))}/>
    </label>
    <input type="hidden" name="photo_paths" value={JSON.stringify(paths)}/>
    {notice&&<p role="status">{notice}</p>}
    <button className="primary" disabled={busy||(!existing&&!paths.length)}>{busy?'Uploading photos…':'Save official listing'}</button>
  </div>;
}
