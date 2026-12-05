// Certain WebKit camera devices report an overconstrained result even with ideal
// preferences. Retry only that case, not a denied permission or a closed camera.
export async function openSmartScanStream(signal:AbortSignal){
  const media=navigator.mediaDevices;
  try{
    return await media.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280}}});
  }catch(error){
    const name=typeof error==='object'&&error&&'name' in error?error.name:null;
    if(signal.aborted||(name!=='OverconstrainedError'&&name!=='ConstraintNotSatisfiedError'))throw error;
    return media.getUserMedia({audio:false,video:true});
  }
}

// Only an owned scan camera is eligible. A borrowed broadcast track is
// deliberately never reconfigured, as that could interrupt the livestream.
export async function preferSmartScanContinuousFocus(stream:MediaStream,signal:AbortSignal){
  if(signal.aborted)return;
  try{
    const track=stream.getVideoTracks()[0];
    const caps=track?.getCapabilities?.() as (MediaTrackCapabilities&{focusMode?:string[]})|undefined;
    if(signal.aborted||!track||!caps?.focusMode?.includes('continuous'))return;
    const mode={focusMode:'continuous'} as MediaTrackConstraintSet;
    await track.applyConstraints({advanced:[mode]});
  }catch{/* An unsupported autofocus preference must not prevent scanning. */}
}

// Do not wait indefinitely on Safari's play() promise: a usable frame may
// arrive through autoplay even if the promise has not resolved yet.
export function waitForSmartScanPlayback(video:HTMLVideoElement,signal:AbortSignal,timeoutMs=8000):Promise<void>{
  return new Promise((resolve,reject)=>{
    let settled=false;
    const events=['playing','loadeddata','canplay','timeupdate'];
    const timer=setTimeout(()=>finish(new Error('Camera playback did not start. Tap Open Camera to retry.')),timeoutMs);
    const stop=()=>finish(signal.reason??new DOMException('Camera closed','AbortError'));
    function finish(error?:unknown){
      if(settled)return;
      settled=true;
      clearTimeout(timer);
      for(const event of events)video.removeEventListener(event,check);
      signal.removeEventListener('abort',stop);
      if(error)reject(error);else resolve();
    }
    function check(){
      if(!video.paused&&video.readyState>=2&&video.videoWidth&&video.videoHeight)finish();
    }
    for(const event of events)video.addEventListener(event,check);
    signal.addEventListener('abort',stop,{once:true});
    if(signal.aborted){stop();return;}
    video.muted=true;
    video.defaultMuted=true;
    video.playsInline=true;
    check();
    if(settled)return;
    try{
      void video.play().then(check,error=>{
        check();
        if(typeof error==='object'&&error&&'name' in error&&error.name==='NotAllowedError')finish(error);
      });
    }catch(error){finish(error);}
  });
}

// The broadcast SDK can attach its existing video after the Studio control is
// enabled. Wait only for that source; never open an additional device camera.
export function waitForSmartScanSource<T>(read:()=>T|undefined,signal:AbortSignal,timeoutMs=5000,pollMs=100):Promise<T>{
  return new Promise((resolve,reject)=>{
    const expire=setTimeout(()=>finish(new Error('The broadcast camera is not ready. Tap Open Camera to retry.')),timeoutMs);
    let retry:ReturnType<typeof setTimeout>|undefined;
    const abort=()=>finish(signal.reason??new DOMException('Camera closed','AbortError'));
    function finish(error:unknown,value?:T){
      clearTimeout(expire);
      clearTimeout(retry);
      signal.removeEventListener('abort',abort);
      if(error||value===undefined)reject(error);else resolve(value);
    }
    function check(){
      if(signal.aborted){abort();return;}
      try{
        const found=read();
        if(found!==undefined){finish(null,found);return;}
        retry=setTimeout(check,pollMs);
      }catch(error){finish(error);}
    }
    signal.addEventListener('abort',abort,{once:true});
    check();
  });
}
