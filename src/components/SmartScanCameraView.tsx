'use client';

import type {ReactNode,Ref} from 'react';
import styles from './SmartScanCameraView.module.css';
import reticle from './SmartScanCameraReticle.module.css';

export default function SmartScanCameraView({dialogRef,videoRef,message,onClose,onCollapseResult,result,children}:{
  dialogRef:Ref<HTMLDialogElement>;videoRef:Ref<HTMLVideoElement>;message:string;onClose:()=>void;onCollapseResult:()=>void;result?:ReactNode;children?:ReactNode;
}){
  return <dialog ref={dialogRef} aria-label="SoldKicks SmartScan™ camera" className={`smartscan-camera-view ${styles.camera}`} onCancel={event=>{
    event.preventDefault();
    if(result)onCollapseResult();else onClose();
  }}>
    <video ref={videoRef} autoPlay muted playsInline aria-label="Live camera preview"/>
    <div aria-hidden="true" className={reticle.reticle} data-locked={Boolean(result)}/>
    <header className={styles.header}>
      <div className={styles.brand}>
        <strong>SoldKicks SmartScan™</strong>
        <span>Scan. Identify. Discover.</span>
      </div>
      <div className={styles.navigation}>
        <button type="button" className="min-h-11" onClick={onClose}>← Back</button>
        <button type="button" className="min-h-11" onClick={onClose}>Close Camera</button>
      </div>
    </header>
    <div className="smartscan-camera-controls" inert={Boolean(result)} aria-hidden={Boolean(result)}>
      <p>Center the whole sneaker or boot. Try a well-lit side view, or move closer to the tag.</p>
      {message&&<p role="status">{message}</p>}
      <div className="flex flex-wrap justify-center gap-2">{children}</div>
    </div>
    <section aria-label="SoldKicks SmartScan™ identification" className={styles.sheet} data-shown={Boolean(result)} inert={!result} aria-hidden={!result}>
      <div className={styles.handle} aria-hidden="true"/>
      <div className={styles.sheetActions}>
        {result&&<button type="button" className="min-h-11" onClick={onCollapseResult}><span aria-hidden="true">▼ </span>Back to Scan</button>}
      </div>
      <div className={styles.sheetContent}>{result}</div>
    </section>
  </dialog>;
}
