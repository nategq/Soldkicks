'use client';

import Image from 'next/image';
import Link from 'next/link';
import {useId,useState,type FormEvent,type ReactNode} from 'react';
import {saveDashboardStudio} from '@/app/profile/dashboard-studio-actions';
import {dashboardThemes,moveDashboardModule,normalizeDashboardPreferences,visibleDashboardModules,type DashboardKind,type DashboardPreferences,type DashboardStudioModule} from '@/lib/dashboard-studio';

export type StudioState={kind:DashboardKind;preferences:DashboardPreferences;modules:DashboardStudioModule[];image:string|null};

export default function DashboardStudio({initial,heading,children}:{initial:StudioState|null;heading:ReactNode;children:ReactNode}){
  if(!initial)return <>{heading}{children}</>;
  return <Workspace initial={initial} heading={heading}>{children}</Workspace>;
}

function Workspace({initial,heading,children}:{initial:StudioState;heading:ReactNode;children:ReactNode}){
  const {kind,modules}=initial;
  const [saved,setSaved]=useState(initial.preferences);
  const [draft,setDraft]=useState(initial.preferences);
  const [image,setImage]=useState(initial.image);
  const [removeImage,setRemoveImage]=useState(false);
  const [editing,setEditing]=useState(false);
  const [workspaceOpen,setWorkspaceOpen]=useState(false);
  const workspacePanelId=useId();
  const workspaceExpanded=kind==='seller'||workspaceOpen;
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const settings=editing?draft:saved;
  const theme=dashboardThemes.find(t=>t.id===settings.theme)??dashboardThemes[0];
  const activeImage=editing&&removeImage?null:image;
  const visible=visibleDashboardModules(modules,settings);
  const byId=new Map(modules.map(m=>[m.id,m]));
  const editOrder=draft.order.filter(id=>byId.has(id));
  const backdrop=Boolean(activeImage||theme.texture);

  function move(id:string,direction:-1|1){
    const moved=moveDashboardModule(editOrder,id,direction);
    setDraft(previous=>({...previous,order:[...moved,...previous.order.filter(key=>!moved.includes(key))]}));
  }
  function toggle(id:string,field:'pinned'|'hidden'){
    setDraft(previous=>{
      const removing=previous[field].includes(id);
      return {...previous,[field]:removing?previous[field].filter(key=>key!==id):[...previous[field],id],
        ...(field==='hidden'&&!removing?{pinned:previous.pinned.filter(key=>key!==id)}:{})};
    });
  }
  async function save(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const form=new FormData(event.currentTarget);
    form.set('settings',JSON.stringify({kind,...normalizeDashboardPreferences(draft,kind),removeImage}));
    setBusy(true);
    setMessage('');
    try{
      const result=await saveDashboardStudio(form);
      if(!result.ok){setMessage(result.message);return;}
      setSaved(result.preferences);
      setDraft(result.preferences);
      if(result.imageChanged)setImage(result.image);
      setEditing(false);
      setRemoveImage(false);
      setMessage('Dashboard saved to your account.');
    }catch{setMessage('Dashboard settings could not be saved.');}
    finally{setBusy(false);}
  }

  return <div data-dashboard-studio={kind} className={'relative isolate min-w-0 space-y-4 '+(backdrop?'overflow-hidden rounded-2xl p-2 sm:p-4':'')}>
    {backdrop&&<div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden="true"
      style={{backgroundColor:'#0c111b',backgroundImage:theme.texture||undefined}}>
      {activeImage&&<Image unoptimized fill alt="" sizes="100vw" src={'data:image/webp;base64,'+activeImage} className="object-cover"/>}
      <div className={'absolute inset-0 '+(activeImage?'bg-zinc-950/85':'bg-zinc-950/50')}/>
    </div>}
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-[1] overflow-hidden">
      <Image src="/sold-kicks-mark.webp" alt="" width={260} height={260} unoptimized
        className="absolute right-1 top-3 h-auto w-32 opacity-[.09] grayscale sm:right-6 sm:w-64"/>
    </div>
    <div className="relative min-w-0 space-y-2">
      <div className="flex min-w-0 items-center gap-2">
        <Image src="/sold-kicks-mark.webp" alt="SoldKicks" width={38} height={38} unoptimized
          className="size-9 object-contain grayscale"/>
        <p className="text-xs font-semibold uppercase tracking-widest text-zinc-300">{kind==='seller'?'Seller Studio':'Buyer Studio'}</p>
      </div>
      {heading}
      <nav aria-label="Community and live shortcuts" className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {modules.some(module=>module.id==='chat')&&<Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/community">Community Chat</Link>}
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/live-rooms">Live Rooms</Link>
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" href="/auctions">Auctions</Link>
      </nav>
    </div>
    <section aria-label="Dashboard workspace" className="panel min-w-0 space-y-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-lg">My Workspace</h2>{(kind==='seller'||workspaceOpen||editing)&&<p className="muted text-sm">Your private dashboard shortcuts. Making changes here won’t change your public profile or storefront.</p>}</div>
        {kind==='buyer'&&<button type="button" className="button min-h-11" aria-expanded={workspaceOpen} aria-controls={workspacePanelId}
          onClick={()=>setWorkspaceOpen(open=>!open)}>{workspaceOpen?'Hide shortcuts':'Show shortcuts'} <span aria-hidden="true">{workspaceOpen?'▴':'▾'}</span></button>}
        {!editing&&<button type="button" className="button min-h-11" aria-expanded={false} onClick={()=>{setDraft(saved);setEditing(true);setMessage('');}}>Edit Dashboard</button>}
      </header>
      {!editing&&message&&<p role="status" className="text-sm">{message}</p>}
      {editing&&<form onSubmit={save} className="min-w-0 space-y-3" aria-label="Edit Dashboard">
        <fieldset className="grid min-w-0 gap-2 sm:grid-cols-2" disabled={busy}>
          <legend className="mb-2 text-sm font-semibold">Dashboard Theme / Background</legend>
          <label className="min-w-0">Private dashboard theme<select className="w-full" value={draft.theme} onChange={event=>{
            const selected=dashboardThemes.find(t=>t.id===event.currentTarget.value);
            if(selected)setDraft(previous=>({...previous,theme:selected.id}));
          }}>{dashboardThemes.map(t=><option key={t.id} value={t.id}>{t.label}</option>)}</select></label>
          <label className="min-w-0 text-sm">Optional private background image
            <input className="w-full min-w-0" name="image" type="file" accept="image/jpeg,image/png,image/webp" aria-describedby="dashboard-image-hint"/>
            <span id="dashboard-image-hint" className="muted text-xs">JPEG, PNG or WebP, up to 512 KB. The image is resized, stripped of metadata and darkened for contrast. It appears after you save.</span>
          </label>
          {image&&<label className="flex min-w-0 items-center gap-2"><input type="checkbox" className="!w-auto" checked={removeImage} onChange={event=>setRemoveImage(event.currentTarget.checked)}/>Remove current background image</label>}
        </fieldset>
        <fieldset className="min-w-0 space-y-2" disabled={busy}>
          <legend className="mb-2 font-semibold">Workspace modules</legend>
          <p className="muted text-sm">Move cards or pin them above unpinned cards. Hiding a shortcut does not hide your orders, balances, or account notices.</p>
          {editOrder.map((id,index)=>{
            const m=byId.get(id)!;
            const hidden=draft.hidden.includes(id);
            const pinned=draft.pinned.includes(id);
            return <div key={id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-700 p-2">
              <span className="min-w-0 break-words text-sm font-semibold">{m.label}</span>
              <div className="flex min-w-0 flex-wrap gap-1">
                <button type="button" aria-label={'Move '+m.label+' up'} disabled={!index} onClick={()=>move(id,-1)}>↑</button>
                <button type="button" aria-label={'Move '+m.label+' down'} disabled={index===editOrder.length-1} onClick={()=>move(id,1)}>↓</button>
                <button type="button" aria-label={(pinned?'Unpin ':'Pin ')+m.label} aria-pressed={pinned} disabled={hidden} onClick={()=>toggle(id,'pinned')}>{pinned?'Unpin':'Pin'}</button>
                <button type="button" aria-label={(hidden?'Show ':'Hide ')+m.label} aria-pressed={!hidden} onClick={()=>toggle(id,'hidden')}>{hidden?'Show':'Hide'}</button>
              </div>
            </div>;
          })}
        </fieldset>
        <div className="flex flex-wrap gap-2">
          <button className="primary min-h-11" type="submit" disabled={busy}>{busy?'Saving…':'Save Dashboard'}</button>
          <button type="button" disabled={busy} onClick={()=>{setEditing(false);setRemoveImage(false);setDraft(saved);setMessage('');}}>Cancel</button>
          <button type="button" disabled={busy} onClick={()=>{setDraft(normalizeDashboardPreferences({},kind));setRemoveImage(Boolean(image));}}>Reset to defaults</button>
        </div>
        {message&&<p role="status" className="text-sm">{message}</p>}
      </form>}
      <div id={workspacePanelId} inert={!workspaceExpanded} aria-hidden={!workspaceExpanded}
        className={kind==='buyer'?'grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none '+(workspaceExpanded?'grid-rows-[1fr] opacity-100':'grid-rows-[0fr] opacity-0'):undefined}>
      <div className={kind==='buyer'?'min-h-0 overflow-hidden':undefined}>
      {visible.length>0?<ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {visible.map(module=><li key={module.id} className="min-w-0">
          <Link prefetch={false} href={module.href} className="block h-full min-w-0 rounded-xl border border-[#006BB6]/65 bg-[#0c111b] px-3 py-2 hover:border-[#F58426]">
            <span className="block break-words font-semibold">{module.label}{settings.pinned.includes(module.id)&&<small className="ml-2 text-[#ffad69]">Pinned</small>}</span>
            <span className="muted block break-words text-sm">{module.description}</span>
          </Link>
        </li>)}
      </ul>:<p className="muted text-sm">All workspace shortcuts are hidden. Use Edit Dashboard to show them again.</p>}
      </div></div>
    </section>
    {children}
  </div>;
}
