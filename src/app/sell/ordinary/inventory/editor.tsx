'use client';
import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';

type Item={id:string;status:string;brand:string;model_name:string;size_system:string;footwear_sizing:string|null;us_size:number;
  main_color:string|null;condition:string;box_status:string;price_cents:number};
export default function InventoryEditor({item}:{item:Item}){
  const router=useRouter();
  const [remove,setRemove]=useState(false);
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  async function update(method:'PATCH'|'DELETE',fields?:{us_size:number;price_cents:number}){
    setBusy(true);setStatus('');
    try{
      const payload=method==='DELETE'?{id:item.id,ordinary:true}:{id:item.id,ordinary:true,listing_type:'buy_now',
        brand:item.brand,size_system:item.size_system,footwear_sizing:item.footwear_sizing,
        main_color:item.main_color,condition:item.condition,box_status:item.box_status,...fields};
      const response=await fetch('/api/listings',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const data=await response.json();
      if(!response.ok)throw new Error(data.error||'Could not update the listing.');
      setStatus(method==='DELETE'?'Listing removed.':'Listing updated.');
      router.refresh();
    }catch(error){setStatus((error as Error).message);}
    finally{setBusy(false);}
  }
  function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const fields=new FormData(event.currentTarget);
    void update('PATCH',{us_size:Number(fields.get('size')),price_cents:Math.round(Number(fields.get('price'))*100)});
  }
  return <article className="panel space-y-3"><h2>{item.brand} {item.model_name}</h2>
    {item.status==='active'?<><form className="grid gap-3 sm:grid-cols-3" onSubmit={save}>
      <label>Size ({item.size_system})<input name="size" type="number" min={item.size_system==='EU'?36:4}
        max={item.size_system==='EU'?51:16} step=".5" defaultValue={item.us_size} required/></label>
      <label>Price (USD)<input name="price" type="number" min="5" max="10000" step=".01"
        defaultValue={(item.price_cents/100).toFixed(2)} required/></label>
      <button disabled={busy}>Save changes</button>
    </form>{remove?<div className="flex gap-3"><button type="button" disabled={busy} onClick={()=>void update('DELETE')}>Confirm removal</button>
      <button type="button" disabled={busy} onClick={()=>setRemove(false)}>Keep listing</button></div>:
      <button type="button" disabled={busy} onClick={()=>setRemove(true)}>Remove listing</button>}</>:<p>{item.status==='sold'?'Sold':'Unavailable'}</p>}
    <p role="status">{status}</p>
  </article>;
}
