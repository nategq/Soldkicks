'use client';
import {useState} from 'react';
type Photo={path:string;url:string};
export default function PhotoLibrary({selected,onChange,max=8}:{selected:string[];onChange:(paths:string[])=>void;max?:number}){
 const [photos,setPhotos]=useState<Photo[]>([]);
 const [note,setNote]=useState('');
 const [busy,setBusy]=useState(false);
 async function load(){setBusy(true);try{const r=await fetch('/api/photos',{cache:'no-store'});const data=await r.json();if(!r.ok)throw new Error(data.error||'Unable to load photos');setPhotos(Array.isArray(data)?data:data.data??[]);setNote('');}catch(e){setNote((e as Error).message);}finally{setBusy(false);}}
 async function hide(path:string){if(!window.confirm('Hide this photo from your library? Existing listings keep their images.'))return;setBusy(true);try{const r=await fetch('/api/photos',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({path})});if(!r.ok)throw new Error((await r.json()).error||'Unable to hide photo');setPhotos(old=>old.filter(p=>p.path!==path));onChange(selected.filter(p=>p!==path));setNote('Photo hidden. Existing listings are unchanged.');}catch(e){setNote((e as Error).message);}finally{setBusy(false);}}
 return <section className="space-y-2"><h2>My Photo Library</h2><button type="button" disabled={busy} onClick={load}>Select from Previous Photos</button><p>{selected.length} selected</p><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{photos.map(photo=><div key={photo.path}><div role="img" aria-label="Uploaded sneaker photo" className="aspect-square rounded bg-cover bg-center" style={{backgroundImage:'url("'+photo.url+'")'}}/><label><input type="checkbox" checked={selected.includes(photo.path)} disabled={busy||(!selected.includes(photo.path)&&selected.length>=max)} onChange={e=>onChange(e.target.checked?[...selected,photo.path]:selected.filter(p=>p!==photo.path))}/> Reuse photo</label><button type="button" disabled={busy} onClick={()=>hide(photo.path)}>Delete / Hide</button></div>)}</div><p role="status">{note}</p></section>;
}
