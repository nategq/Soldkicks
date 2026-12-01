'use client';
import {useState,useEffect} from 'react';
import {saveBio} from './bio';
export default function BioForm({initial}:{initial:string}){
 const [value,setValue]=useState(initial);
 const [saved,setSaved]=useState(initial);
 const [busy,setBusy]=useState(false);
 const [note,setNote]=useState('');
 useEffect(()=>{if(note!=='Seller bio saved.')return;const timer=setTimeout(()=>setNote(''),3000);return()=>clearTimeout(timer);},[note]);
 return <form className="grid max-w-md gap-2" action={async form=>{setBusy(true);setNote('');try{const result=await saveBio(form);if(result.ok){setSaved(value.trim());setValue(value.trim());setNote('Seller bio saved.');}else setNote('Could not save your bio. Please try again.');}catch{setNote('Could not save your bio. Please try again.');}finally{setBusy(false);}}}>
 <label>Seller Bio / About Me (Optional)<textarea name="bio" rows={3} maxLength={500} value={value} disabled={busy} onChange={e=>{setValue(e.target.value);setNote('');}}/></label>
 <button disabled={busy||value.trim()===saved}>{busy?'Saving…':note==='Seller bio saved.'?'✓ Saved':'Save bio'}</button><p role="status">{note}</p></form>;
}
