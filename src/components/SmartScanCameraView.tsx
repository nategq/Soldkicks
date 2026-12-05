'use client';

import type {ReactNode,Ref} from 'react';

export default function SmartScanCameraView({dialogRef,videoRef,message,onClose,children}:{
  dialogRef:Ref<HTMLDialogElement>;videoRef:Ref<HTMLVideoElement>;message:string;onClose:()=>void;children?:ReactNode;
}){
  return <dialog ref={dialogRef} aria-label="SmartScan camera" className="smartscan-camera-view" onCancel={event=>{
    event.preventDefault();
    onClose();
  }}>
    <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera preview"/>
    <div className="smartscan-camera-controls">
      <p>Center the whole shoe or boot. Try a well-lit side view, or move closer to the tag.</p>
      {message&&<p role="status">{message}</p>}
      <div className="flex flex-wrap justify-center gap-2">
        {children}
        <button type="button" className="min-h-11" onClick={onClose}>← Back</button>
        <button type="button" className="min-h-11" onClick={onClose}>Close Camera</button>
      </div>
    </div>
  </dialog>;
}
