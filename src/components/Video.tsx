'use client';
import {useEffect,useState,type ReactNode} from 'react';
import {StreamVideoClient,StreamVideo,LivestreamPlayer} from '@stream-io/video-react-sdk';
import {send} from '@/lib/market';

type Identity={apiKey:string;user:{id:string}|{type:'anonymous'};token:string};

export function Video({children,spectator=false}:{spectator?:boolean;children:(client:StreamVideoClient)=>ReactNode}){
  const [client,setClient]=useState<StreamVideoClient|null>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    let cancelled=false;
    let instance:StreamVideoClient|undefined;
    const identity=()=>send('stream-token',{spectator}) as Promise<Identity>;
    void identity().then(({apiKey,user,token})=>{
      if(cancelled) return;
      instance='type' in user ? new StreamVideoClient({apiKey,user,token}) :
        new StreamVideoClient({apiKey,user,tokenProvider:async()=>(await identity()).token});
      setClient(instance);
    }).catch(reason=>{if(!cancelled)setError(reason.message);});
    return ()=>{cancelled=true;if(instance)void instance.disconnectUser().catch(console.error);};
  },[spectator]);
  if(error) return <p role="alert" className="panel">{error}</p>;
  if(!client) return <p className="panel" role="status">Connecting video…</p>;
  return <StreamVideo client={client}>{children(client)}</StreamVideo>;
}

export function Player({roomId,spectator=false,muted}:{roomId:string;spectator?:boolean;muted?:boolean}){
  const [error,setError]=useState('');
  return <Video spectator={spectator}>{()=> <><LivestreamPlayer callType="livestream" callId={roomId} joinBehavior="live" layoutProps={muted===undefined?undefined:{muted,showMuteButton:false,showLiveBadge:false}} onError={()=>setError('Live video is unavailable. Reload to reconnect.')}/>
    {error&&<p role="alert">{error}</p>}</>}</Video>;
}
