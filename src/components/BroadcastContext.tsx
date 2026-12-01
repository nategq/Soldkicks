'use client';
import {createContext,useContext,useEffect,useRef,useState,type ReactNode} from 'react';
import {StreamVideoClient,StreamVideo,StreamCall,useCallStateHooks,type Call} from '@stream-io/video-react-sdk';
import {usePathname} from 'next/navigation';
import Link from 'next/link';
import {send} from '@/lib/market';

type Identity={apiKey:string;user:{id:string};token:string};
type Session={client:StreamVideoClient;call:Call;roomId:string;live:boolean;release?:()=>void};
type Controls={session:Session|null;connect:(roomId:string,live:boolean)=>Promise<void>;markLive:()=>void;disconnect:()=>Promise<void>;snapshot:()=>Promise<File>};
const Context=createContext<Controls|null>(null);
export function useBroadcast(){const value=useContext(Context);if(!value)throw new Error('Broadcast provider missing');return value;}

function Camera({call}:{call:Call}){
 const {useLocalParticipant}=useCallStateHooks();
 const stream=useLocalParticipant()?.videoStream;
 const video=useRef<HTMLVideoElement>(null);
 const [paused,setPaused]=useState(false);
 const [note,setNote]=useState('');
 useEffect(()=>{
  const element=video.current;
  if(!element)return;
  element.srcObject=stream??null;
  const check=()=>setPaused(!stream?.getVideoTracks().some(track=>track.readyState==='live'&&track.enabled&&!track.muted)||element.paused);
  const tracks=stream?.getVideoTracks()??[];
  for(const track of tracks){track.addEventListener('mute',check);track.addEventListener('unmute',check);track.addEventListener('ended',check);}
  document.addEventListener('visibilitychange',check);
  element.addEventListener('pause',check);element.addEventListener('playing',check);
  void element.play().catch(check);
  return ()=>{document.removeEventListener('visibilitychange',check);element.removeEventListener('pause',check);element.removeEventListener('playing',check);for(const track of tracks){track.removeEventListener('mute',check);track.removeEventListener('unmute',check);track.removeEventListener('ended',check);}};
 },[stream]);
 async function resume(){try{setNote('');if(!stream?.getVideoTracks().some(track=>track.readyState==='live'&&!track.muted&&track.enabled)){await call.camera.disable();await call.camera.enable();}await video.current?.play();setPaused(false);}catch{setNote('Camera unavailable. Check browser permissions and try again.');}}
 return <><video ref={video} autoPlay muted playsInline className="aspect-video w-full rounded-lg bg-black object-contain"/>{paused&&<button type="button" onClick={resume}>Resume camera</button>}{note&&<p role="status">{note}</p>}</>;
}

export default function BroadcastProvider({children}:{children:ReactNode}){
 const [session,setSession]=useState<Session|null>(null);
 const current=useRef<Session|null>(null);
 const connecting=useRef(false);
 const [ending,setEnding]=useState(false);
 const [endError,setEndError]=useState('');
 async function endLive(){if(!current.current||ending)return;if(!window.confirm('End this broadcast?'))return;setEnding(true);setEndError('');try{await send('rooms',{action:'end',roomId:current.current.roomId});await disconnect();}catch(error){setEndError((error as Error).message);}finally{setEnding(false);}}
 const pathname=usePathname();
 const docked=pathname==='/sell/studio';
 const cameraCard=useRef<HTMLElement>(null);
 async function snapshot(){
  const frame=cameraCard.current?.querySelector('video');
  const stream=frame?.srcObject;
  if(!frame||frame.paused||!frame.videoWidth||!(stream instanceof MediaStream)||
    !stream.getVideoTracks().some(track=>track.readyState==='live'&&track.enabled&&!track.muted)){
   throw new Error('No live camera frame is available. Upload a photo or resume the camera.');
  }
  const canvas=document.createElement('canvas');
  const scale=Math.min(1,1600/Math.max(frame.videoWidth,frame.videoHeight));
  canvas.width=Math.max(1,Math.round(frame.videoWidth*scale));
  canvas.height=Math.max(1,Math.round(frame.videoHeight*scale));
  const context=canvas.getContext('2d');
  if(!context) throw new Error('This browser could not capture a snapshot.');
  context.drawImage(frame,0,0,canvas.width,canvas.height);
  const photo=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.85));
  if(!photo) throw new Error('No snapshot was captured. Try again.');
  return new File([photo],'sneaker-snapshot.jpg',{type:'image/jpeg'});
 }
 useEffect(()=>{
  if(!docked||!session)return;
  const card=cameraCard.current;
  const slot=document.getElementById('studio-camera-slot');
  if(!card||!slot)return;
  function position(){
   if(!card||!slot)return;
   const rect=slot.getBoundingClientRect();
   card.style.position='absolute';
   card.style.left=(rect.left+window.scrollX)+'px';
   card.style.top=(rect.top+window.scrollY)+'px';
   card.style.width=rect.width+'px';
   slot.style.height=card.offsetHeight+'px';
  }
  const observer=new ResizeObserver(position);
  observer.observe(card);observer.observe(slot);observer.observe(document.body);
  window.addEventListener('resize',position);position();
  return ()=>{observer.disconnect();window.removeEventListener('resize',position);card.style.position='';card.style.left='';card.style.top='';card.style.width='';slot.style.height='';};
 },[docked,session]);
 async function connect(roomId:string,live:boolean){
  if(current.current){if(current.current.roomId===roomId)return;throw new Error('End the current broadcast first.');}
  if(connecting.current)throw new Error('Camera is connecting.');
  connecting.current=true;
  let release:(()=>void)|undefined;
  let client:StreamVideoClient|undefined;
  let call:Call|undefined;
  try{
   if(navigator.locks)await new Promise<void>((resolve,reject)=>{void navigator.locks.request('soldkicks-camera-'+roomId,{ifAvailable:true},lock=>{if(!lock){reject(new Error('Camera is already connected in another tab.'));return;}return new Promise<void>(done=>{release=done;resolve();});}).catch(reject);});
   const identity=()=>send('stream-token',{spectator:false}) as Promise<Identity>;
   const {apiKey,user}=await identity();
   client=new StreamVideoClient({apiKey,user,tokenProvider:async()=>(await identity()).token});
   call=client.call('livestream',roomId);
   await call.join();await call.camera.enable();await call.microphone.enable();
   const next={client,call,roomId,live,release};current.current=next;setSession(next);
  }catch(error){await call?.leave().catch(()=>{});await client?.disconnectUser().catch(()=>{});release?.();throw error;}
  finally{connecting.current=false;}
 }
 function markLive(){if(current.current){const next={...current.current,live:true};current.current=next;setSession(next);}}
 async function disconnect(){const old=current.current;if(!old)return;current.current=null;setSession(null);try{await old.call.leave();}finally{try{await old.client.disconnectUser();}finally{old.release?.();}}}
 useEffect(()=>{
  const exit=(event:PageTransitionEvent)=>{const active=current.current;if(!event.persisted&&active?.live)void fetch('/api/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'end',roomId:active.roomId}),keepalive:true}).catch(()=>{});};
  window.addEventListener('pagehide',exit);return ()=>window.removeEventListener('pagehide',exit);
 },[]);
 return <Context.Provider value={{session,connect,markLive,disconnect,snapshot}}>
  {session&&<aside ref={cameraCard} aria-label="Local broadcast camera" className={docked?'z-10 rounded-xl bg-zinc-950 p-2':'fixed right-3 z-50 w-56 max-w-[65vw] rounded-xl border border-zinc-700 bg-zinc-950 p-2 shadow-xl'} style={docked?undefined:{bottom:'calc(env(safe-area-inset-bottom) + 16px)'}}>
   <div className="flex items-center justify-between gap-2"><strong className={session.live?'text-red-400':'text-zinc-300'}>{session.live?'● LIVE':'Camera preview'}</strong>{!docked&&<Link href="/sell/studio" aria-label="Expand camera and return to Studio">↗</Link>}</div>
   <StreamVideo client={session.client}><StreamCall call={session.call}><Camera call={session.call}/></StreamCall></StreamVideo>
   {!docked&&<><Link href="/sell/studio" className="button mt-2 block text-center">Return to Studio</Link><button type="button" disabled={ending} onClick={endLive} className="mt-2 w-full text-red-400">{ending?"Ending…":"End Live"}</button>{endError&&<p role="alert">{endError}</p>}</>}
  </aside>}
  {children}
 </Context.Provider>;
}
