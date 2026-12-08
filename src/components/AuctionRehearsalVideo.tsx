'use client';
import {useEffect,useRef,useState} from 'react';
import {hasVideo,ParticipantView,StreamCall,StreamVideo,StreamVideoClient,useCallStateHooks,type Call} from '@stream-io/video-react-sdk';
import {parseRehearsalStreamIdentity,rehearsalMediaRequest,rehearsalStreamEndpoint} from '@/lib/soldkicks-auction-rehearsal-media.mjs';

type Role='host'|'viewer';
type Session={client:StreamVideoClient;call:Call};

function Frame({role}:{role:Role}){
  const {useLocalParticipant,useRemoteParticipants}=useCallStateHooks();
  const me=useLocalParticipant();
  const guests=useRemoteParticipants();
  const participant=role==='host'?me:guests.find(hasVideo)??null;
  if(!participant)return <p role="status" className="p-3">Waiting for the host’s test video.</p>;
  return <ParticipantView participant={participant} trackType="videoTrack" muteAudio={role==='host'}/>;
}

async function readIdentity(role:Role){
  const response=await fetch(rehearsalStreamEndpoint,{method:'POST',credentials:'same-origin',redirect:'error',
    cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(rehearsalMediaRequest)});
  const i=response.ok?parseRehearsalStreamIdentity(await response.json(),role):null;
  if(!i)throw Error('Rehearsal video unavailable');
  return i;
}
async function close(s:Session){
  await Promise.allSettled([s.call.camera.disable({forceStop:true}),s.call.microphone.disable({forceStop:true})]);
  try{await s.call.leave();}finally{await s.client.disconnectUser();}
}

export default function AuctionRehearsalVideo({role}:{role:Role}){
  const [session,setSession]=useState<Session|null>(null);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const pending=useRef(false);
  const current=useRef<Session|null>(null);
  const generation=useRef(0);
  useEffect(()=>()=>{generation.current++;const old=current.current;current.current=null;if(old)void close(old).catch(()=>{});},[]);
  async function connect(){
    if(pending.current||current.current)return;
    pending.current=true;setBusy(true);setNotice('');
    const attempt=generation.current;
    let next:Session|null=null,client:StreamVideoClient|null=null;
    try{
      const first=await readIdentity(role);
      if(generation.current!==attempt)return;
      client=new StreamVideoClient({apiKey:first.apiKey,user:{id:first.userId},tokenProvider:async()=>{
        const renewed=await readIdentity(role);
        if(renewed.apiKey!==first.apiKey||renewed.callType!==first.callType||renewed.callId!==first.callId||
          renewed.userId!==first.userId||renewed.canPublish!==first.canPublish)throw Error('Rehearsal session changed');
        return renewed.token;
      }});
      const call=client.call(first.callType,first.callId);next={client,call};
      await call.camera.disable();await call.microphone.disable();
      await call.join({create:false});
      if(generation.current!==attempt){await close(next);return;}
      if(first.canPublish){await call.camera.enable();await call.microphone.enable();if(call.state.backstage)await call.goLive({}, {notify:false});}
      if(generation.current!==attempt){await close(next);return;}
      current.current=next;setSession(next);
    }catch{
      if(next)await close(next).catch(()=>{});
      else if(client)await client.disconnectUser().catch(()=>{});
      if(generation.current===attempt)setNotice('Test video could not connect. Make sure the private test video is configured. Hosts may also need to allow camera and microphone access.');
    }finally{pending.current=false;if(generation.current===attempt)setBusy(false);}
  }
  async function leave(){
    const old=current.current;if(!old)return;
    current.current=null;setSession(null);pending.current=true;setBusy(true);
    try{await close(old);}catch{}finally{pending.current=false;setBusy(false);}
  }
  return <section className="panel min-w-0 space-y-3" aria-label="Private test video">
    <h2>Test video</h2>
    {!session&&<button type="button" className="primary min-h-11" disabled={busy} onClick={()=>void connect()}>
      {busy?'Connecting…':role==='host'?'Start test camera and microphone':'Join test video'}
    </button>}
    {session&&<>
      <div className="str-video aspect-video overflow-hidden rounded-xl bg-black [&_video]:object-contain!">
        <StreamVideo client={session.client}><StreamCall call={session.call}><Frame role={role}/></StreamCall></StreamVideo>
      </div>
      <button type="button" className="button min-h-11" disabled={busy} onClick={()=>void leave()}>
        {role==='host'?'Stop test video':'Leave test video'}
      </button>
    </>}
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
