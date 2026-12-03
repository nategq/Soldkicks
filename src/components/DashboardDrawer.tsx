'use client';

import Link from 'next/link';
import {useId,useRef,useState} from 'react';
import styles from './DashboardDrawer.module.css';

export type DrawerItem={label:string;href:string};

export default function DashboardDrawer({items,active,label}:{items:DrawerItem[];active?:string;label:string}){
  const dialog=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  const id=useId();
  function show(){
    if(!dialog.current||dialog.current.open)return;
    dialog.current.showModal();
    setOpen(true);
  }
  function close(){
    dialog.current?.close();
  }
  return <>
    <button type="button" ref={trigger} onClick={show} aria-label={'Open '+label}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={id} className={styles.toggle}>
      <svg width="21" height="21" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h16" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
      </svg>
    </button>
    <dialog id={id} ref={dialog} aria-labelledby={id+'-heading'} className={styles.drawer}
      onClose={()=>{setOpen(false);trigger.current?.focus();}}
      onClick={event=>{if(event.target===event.currentTarget)close();}}>
      <div className={styles.content}>
        <div className={styles.header}><h2 id={id+'-heading'}>{label}</h2>
          <button type="button" className={styles.toggle} aria-label={'Close '+label} onClick={close}>
            <span aria-hidden="true">✕</span>
          </button>
        </div>
        <nav aria-label={label}>
          <ul>{items.map(({label:entry,href})=><li key={href}>
            {href.startsWith('https://')||href.startsWith('mailto:')
              ?<a href={href} target={href.startsWith('https://')?'_blank':undefined} rel={href.startsWith('https://')?'noopener noreferrer':undefined}
                onClick={close} className={styles.link}>{entry}</a>
              :<Link href={href} aria-current={active===href?'page':undefined}
                onClick={close} className={styles.link}>{entry}</Link>}
          </li>)}</ul>
        </nav>
      </div>
    </dialog>
  </>;
}
