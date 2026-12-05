'use client';

import Link from 'next/link';
import {useCallback,useEffect,useRef,useState,type FormEvent} from 'react';
import {footwearLibraryQuery,isFootwearLibraryProductId,parseFootwearLibraryFilters} from '@/lib/footwear-library-filters';

const full='/footwear-library';
const endpoint='/api/footwear-library/home';
const sectionId='footwear-library';
const shortcut='soldkicks:open-footwear-library';
type Fields={q:string;brand:string;stock:boolean};
type Style={id:string;brand:string;model:string;colorway:string|null;style_code:string|null;available_quantity:number};
const initial:Fields={q:'',brand:'',stock:false};
const popular=['Nike','Air Jordan','Jordan','Adidas','New Balance','Timberland','ASICS'];
function qs(fields:Fields){
  return footwearLibraryQuery(parseFootwearLibraryFilters({q:fields.q,brand:fields.brand,stock:fields.stock?'1':''}));
}
function productHref(id:string,fields:Fields){
  const p=new URLSearchParams(qs(fields));
  p.set('from','home');
  return full+'/'+encodeURIComponent(id)+'?'+p;
}
export function HomeLibraryShortcut(){
  return <a href={'#'+sectionId} onClick={()=>window.dispatchEvent(new Event(shortcut))}
    className="inline-flex min-h-11 items-center text-sm font-semibold underline decoration-[#F58426]/70 underline-offset-4">
    Footwear Library™
  </a>;
}

export default function HomeFootwearLibrary(){
  const [expanded,setExpanded]=useState(false);
  const [fields,setFields]=useState<Fields>(initial);
  const [submitted,setSubmitted]=useState<Fields|null>(null);
  const [brands,setBrands]=useState<string[]|null>(null);
  const [brandError,setBrandError]=useState(false);
  const [rows,setRows]=useState<Style[]|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const activeRequest=useRef<AbortController|null>(null);
  const toggle=useRef<HTMLButtonElement>(null);
  const restoreResult=useRef<string|null>(null);

  const search=useCallback(async (values:Fields)=>{
    activeRequest.current?.abort();
    setError('');
    setRows(null);
    const query=qs(values);
    if(!query){setLoading(false);setSubmitted(null);return;}
    const request=new AbortController();
    activeRequest.current=request;
    setSubmitted(values);
    setLoading(true);
    try{
      const response=await fetch(endpoint+query,{signal:request.signal});
      if(!response.ok)throw new Error('Search unavailable');
      const payload: {styles:Style[]}=await response.json();
      if(!request.signal.aborted)setRows(payload.styles);
    }catch{
      if(!request.signal.aborted)setError('Search is temporarily unavailable. Try again or open the full library.');
    }finally{
      if(!request.signal.aborted)setLoading(false);
    }
  },[]);

  useEffect(()=>{
    function open(){setExpanded(true);}
    window.addEventListener(shortcut,open);
    const frame=window.requestAnimationFrame(()=>{
      const p=new URLSearchParams(window.location.search);
      if(p.get('library')!=='1'&&window.location.hash!=='#'+sectionId)return;
      open();
      const values={q:(p.get('q')??'').slice(0,96),brand:(p.get('brand')??'').slice(0,64),stock:p.get('stock')==='1'};
      setFields(values);
      const result=p.get('result')??'';
      if(isFootwearLibraryProductId(result))restoreResult.current=result;
      if(qs(values))void search(values);
    });
    return ()=>{
      window.cancelAnimationFrame(frame);
      window.removeEventListener(shortcut,open);
      activeRequest.current?.abort();
    };
  },[search]);

  useEffect(()=>{
    if(!expanded||brands!==null)return;
    const request=new AbortController();
    fetch(endpoint+'?mode=brands',{signal:request.signal})
      .then(response=>{if(!response.ok)throw new Error('Unavailable');return response.json() as Promise<{brands:string[]}>;})
      .then(payload=>{if(!request.signal.aborted){setBrands(payload.brands);setBrandError(false);}})
      .catch(()=>{if(!request.signal.aborted)setBrandError(true);});
    return ()=>request.abort();
  },[expanded,brands]);

  useEffect(()=>{
    if(!expanded||!rows||!restoreResult.current)return;
    const card=document.getElementById('home-style-'+restoreResult.current);
    restoreResult.current=null;
    if(!card)return;
    card.scrollIntoView({block:'nearest',behavior:'instant'});
    card.querySelector('a')?.focus({preventScroll:true});
  },[expanded,rows]);

  function run(values:Fields){
    setFields(values);
    const url=new URL(window.location.href);
    const params=new URLSearchParams(qs(values));
    for(const key of ['q','brand','stock']){
      const value=params.get(key);
      if(value)url.searchParams.set(key,value);else url.searchParams.delete(key);
    }
    restoreResult.current=null;
    url.searchParams.delete('result');
    url.searchParams.set('library','1');
    url.hash=sectionId;
    window.history.replaceState(window.history.state,'',url);
    void search(values);
  }
  function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();run(fields);}
  const brandSet=brands??[];
  const shortcuts=popular.flatMap(b=>{
    const match=brandSet.find(candidate=>candidate.toLowerCase()===b.toLowerCase());
    return match?[match]:[];
  }).slice(0,4);

  return <section id={sectionId} aria-labelledby="footwear-library-heading" className="scroll-mt-32">
    <div className="panel border-[#F58426]/40">
      <h2 id="footwear-library-heading">
        <button type="button" ref={toggle} aria-expanded={expanded} aria-controls="home-library-search"
          onClick={()=>setExpanded(open=>!open)}
          className="flex min-h-11 w-full items-center gap-3 rounded text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#F58426]">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-[#F58426]">
            <circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>
          </svg>
          <span className="flex-1 text-base font-semibold sm:text-lg">SoldKicks Footwear Library™</span>
          <span aria-hidden="true" className={'text-[#F58426] motion-safe:transition-transform '+(expanded?'rotate-180':'')}>▾</span>
        </button>
      </h2>
      <p className="muted text-sm">Find verified sneakers, shoes and boots, whether or not they’re for sale.</p>
      <div id="home-library-search" inert={!expanded}
        className={'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-300 '+(expanded?'grid-rows-[1fr] opacity-100':'grid-rows-[0fr] opacity-0')}>
        <div className="min-h-0 overflow-hidden">
          <div className="space-y-3 pt-4">
            <form action={full} method="get" onSubmit={submit} className="space-y-2">
              <label htmlFor="home-library-q" className="block text-sm font-semibold">Search Sneakers, Shoes, Boots &amp; More</label>
              <input id="home-library-q" type="search" name="q" value={fields.q} maxLength={96}
                onChange={e=>setFields({...fields,q:e.target.value})}
                className="min-h-11 w-full" placeholder="Brand, model, colorway, style code or barcode"/>
              <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
                <label className="grid min-w-0 gap-1 text-sm">Brand
                  <select name="brand" value={fields.brand} onChange={e=>setFields({...fields,brand:e.target.value})}
                    className="min-h-11 min-w-0">
                    <option value="">All brands</option>
                    {fields.brand&&!brandSet.includes(fields.brand)&&<option>{fields.brand}</option>}
                    {brandSet.map(b=><option key={b}>{b}</option>)}
                  </select>
                </label>
                <label className="inline-flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" name="stock" value="1" checked={fields.stock} onChange={e=>setFields({...fields,stock:e.target.checked})}/>
                  In stock only
                </label>
                <button type="submit" className="button primary min-h-11">Search</button>
              </div>
            </form>
            {brandError&&<p className="text-sm" role="status">Brand choices are temporarily unavailable. You can still search by name or code.</p>}
            {shortcuts.length>0&&<div aria-label="Popular brands" className="flex flex-wrap gap-2">
              {shortcuts.map(brand=><button key={brand} type="button" className="button min-h-9 px-2 py-1 text-xs"
                aria-pressed={fields.brand===brand} onClick={()=>run({...fields,brand})}>{brand}</button>)}
            </div>}
            {loading&&<p role="status" className="text-sm">Searching verified footwear…</p>}
            {error&&<p role="status" className="text-sm">{error}</p>}
            {rows&&submitted&&<ul className="space-y-2 text-sm" aria-label="Footwear matches">
              {!rows.length&&<li>No verified matches. Try another search or clear a filter.</li>}
              {rows.map(style=><li key={style.id} id={'home-style-'+style.id} className="scroll-mt-32 rounded border border-zinc-700 px-3 py-2">
                <Link prefetch={false} href={productHref(style.id,submitted)} className="font-semibold underline decoration-[#F58426]">
                  {style.brand} {style.model}
                </Link>
                <p className="muted">{[style.colorway,style.style_code].filter(Boolean).join(' · ')}</p>
                <p>{style.available_quantity>0?style.available_quantity+(style.available_quantity===1?' pair available':' pairs available'):'Not currently for sale'}</p>
              </li>)}
            </ul>}
            <div className="flex flex-wrap gap-2">
              <Link href={full+qs(fields)} prefetch={false} className="button min-h-11">Explore Full Footwear Library</Link>
              <button className="button min-h-11 text-sm" type="button" onClick={()=>{setExpanded(false);toggle.current?.focus({preventScroll:true});}}>
                <span aria-hidden="true">▴</span> Collapse Library
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>;
}
