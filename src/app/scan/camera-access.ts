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
