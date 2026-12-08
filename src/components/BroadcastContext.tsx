'use client';
import {createContext,useCallback,useContext,useEffect,useEffectEvent,useRef,useState,type ReactNode} from 'react';
import {StreamVideoClient,StreamVideo,StreamCall,useCallStateHooks,type Call} from '@stream-io/video-react-sdk';
import {usePathname} from 'next/navigation';
import Link from 'next/link';
import {send} from '@/lib/market';
import {browserDb} from '@/lib/browser';

type Identity={apiKey:string;user:{id:string};token:string};
type Session={client:StreamVideoClient;call:Call;roomId:string;live:boolean;pilot?:boolean;release?:()=>void};
type Controls={session:Session|null;connect:(roomId:string,live:boolean,pilot?:boolean)=>Promise<void>;markLive:()=>void;disconnect:()=>Promise<void>;snapshot:(frame:HTMLVideoElement|null)=>Promise<File>};
const Context=createContext<Controls|null>(null);
export function useBroadcast(){const value=useContext(Context);if(!value)throw new Error('Broadcast provider missing');return value;}

function Camera({call,onVideo}:{call:Call;onVideo?:(element:HTMLVideoElement|null)=>void}){
 const video=useRef<HTMLVideoElement>(null);
 const attachVideo=useCallback((element:HTMLVideoElement|null)=>{
  video.current=element;
  onVideo?.(element);
 },[onVideo]);
 const {useLocalParticipant}=useCallStateHooks();
 const stream=useLocalParticipant()?.videoStream;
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
  return ()=>{document.removeEventListener('visibilitychange',check);element.removeEventListener('pause',check);element.removeEventListener('playing',check);element.srcObject=null;for(const track of tracks){track.removeEventListener('mute',check);track.removeEventListener('unmute',check);track.removeEventListener('ended',check);}};
 },[stream]);
 async function resume(){try{setNote('');if(!stream?.getVideoTracks().some(track=>track.readyState==='live'&&!track.muted&&track.enabled)){await call.camera.disable();await call.camera.enable();}await video.current?.play();setPaused(false);}catch{setNote('Camera unavailable. Check browser permissions and try again.');}}
 return <><video ref={attachVideo} autoPlay muted playsInline className="aspect-video w-full rounded-lg bg-black object-contain"/>{paused&&<button type="button" onClick={resume}>Resume camera</button>}{note&&<p role="status">{note}</p>}</>;
}

export default function BroadcastProvider({children}:{children:ReactNode}){
 const [session,setSession]=useState<Session|null>(null);
 const current=useRef<Session|null>(null);
 const connecting=useRef(false);
 const [ending,setEnding]=useState(false);
 const [endError,setEndError]=useState('');
 const [endedByModeration,setEndedByModeration]=useState(false);
 async function endLive(){if(!current.current||ending)return;if(!window.confirm('End this broadcast?'))return;setEnding(true);setEndError('');try{
  const old=current.current;
  if(old.pilot){const r=await fetch('/api/live/direct-auction',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'end_broadcast',roomId:old.roomId})});
    if(!r.ok||(await r.json()).state!=='ended')throw Error('The pilot auction is still active. Keep the room open until settlement.');
  }else await send('rooms',{action:'end',roomId:old.roomId});
  await disconnect();
 }catch(error){setEndError((error as Error).message);}finally{setEnding(false);}}
 const pathname=usePathname();
 const docked=pathname==='/sell/studio'||pathname==='/sell/studio/live-pilot';
 async function snapshot(frame:HTMLVideoElement|null){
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
 async function connect(roomId:string,live:boolean,pilot=false){
  if(current.current){if(current.current.roomId===roomId)return;throw new Error('End the current broadcast first.');}
  if(connecting.current)throw new Error('Camera is connecting.');
  connecting.current=true;
  setEndedByModeration(false);
  let release:(()=>void)|undefined;
  let client:StreamVideoClient|undefined;
  let call:Call|undefined;
  try{
   if(navigator.locks)await new Promise<void>((resolve,reject)=>{void navigator.locks.request('soldkicks-camera-'+roomId,{ifAvailable:true},lock=>{if(!lock){reject(new Error('Camera is already connected in another tab.'));return;}return new Promise<void>(done=>{release=done;resolve();});}).catch(reject);});
   const identity=()=>send('stream-token',{spectator:false,roomId}) as Promise<Identity>;
   const {apiKey,user}=await identity();
   client=new StreamVideoClient({apiKey,user,tokenProvider:async()=>(await identity()).token});
   call=client.call('livestream',roomId);
   await call.join();await call.camera.enable();await call.microphone.enable();
   const next={client,call,roomId,live,pilot,release};current.current=next;setSession(next);
  }catch(error){await call?.leave().catch(()=>{});await client?.disconnectUser().catch(()=>{});release?.();throw error;}
  finally{connecting.current=false;}
 }
 function markLive(){if(current.current){const next={...current.current,live:true};current.current=next;setSession(next);}}
 async function disconnect(){
  const old=current.current;if(!old)return;current.current=null;setSession(null);
  try{
   await Promise.allSettled([old.call.camera.disable({forceStop:true}),old.call.microphone.disable({forceStop:true})]);
   await old.call.leave();
  }finally{try{await old.client.disconnectUser();}finally{old.release?.();}}
 }
 const roomId=session?.roomId;
 const shutDownClosedRoom=useEffectEvent((id:string,moderated:boolean)=>{
  const active=current.current;
  if(active?.roomId!==id)return;
  if(moderated)setEndedByModeration(true);
  void disconnect().catch(()=>undefined);
 });
 useEffect(()=>{
  if(!roomId)return;
  const client=browserDb();
  let active=true;
  const check=async()=>{
   const {data}=await client.from('live_streams').select('status,moderation_ended_at').eq('id',roomId).maybeSingle();
   if(active&&data?.status==='ended')shutDownClosedRoom(roomId,Boolean(data.moderation_ended_at));
  };
  const channel=client.channel('broadcast-end-'+roomId)
   .on('postgres_changes',{event:'UPDATE',schema:'public',table:'live_streams',filter:'id=eq.'+roomId},({new:row})=>{
    if(active&&row.status==='ended')shutDownClosedRoom(roomId,Boolean(row.moderation_ended_at));
   }).subscribe(status=>{if(status==='SUBSCRIBED')void check();});
  void check();
  const poll=setInterval(()=>void check(),5000);
  return ()=>{active=false;clearInterval(poll);void client.removeChannel(channel);};
 },[roomId]);
 useEffect(()=>{
  const exit=(event:PageTransitionEvent)=>{const active=current.current;if(!event.persisted&&active?.live&&!active.pilot)void fetch('/api/rooms',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'end',roomId:active.roomId}),keepalive:true}).catch(()=>{});};
  window.addEventListener('pagehide',exit);return ()=>window.removeEventListener('pagehide',exit);
 },[]);
 return <Context.Provider value={{session,connect,markLive,disconnect,snapshot}}>
  {endedByModeration&&<p role="status" className="shell py-2 text-sm text-amber-200">SoldKicks ended this broadcast.</p>}
  {session&&!docked&&<aside aria-label="Local broadcast camera" className="relative z-10 mx-auto flex max-w-full flex-wrap items-center justify-center gap-2 border-b border-zinc-700 bg-zinc-950 p-2">
   <div className="w-20 shrink-0"><BroadcastCamera session={session}/></div>
   <Link href={session.pilot?"/sell/studio/live-pilot":"/sell/studio"} className="button mt-2 block text-center">Return to Studio</Link>
   <button type="button" disabled={ending} onClick={endLive} className="text-red-400">{ending?"Ending…":"End Live"}</button>
   {endError&&<p role="alert">{endError}</p>}
  </aside>}
  {children}
 </Context.Provider>;
}


export function BroadcastCamera({session,onVideo}:{session:Session;onVideo?:(element:HTMLVideoElement|null)=>void}){
 return <div className="space-y-2 rounded-xl bg-zinc-950 p-2">
  <strong className={session.live?'text-red-400':'text-zinc-300'}>{session.live?'● LIVE':'Camera preview'}</strong>
  <StreamVideo client={session.client}><StreamCall call={session.call}><Camera call={session.call} onVideo={onVideo}/></StreamCall></StreamVideo>
 </div>;
}
