import {useId,useState} from 'react';

import {auctionDurationPresets,auctionDurationUnitSeconds,formatLocalMinute} from './auction-timing';

export default function AuctionTimingFields({scheduled,onSchedule}:{scheduled:boolean;onSchedule:(value:boolean)=>void}){
  const [selected,setSelected]=useState<number|'custom'>(86400);
  const [unit,setUnit]=useState<keyof typeof auctionDurationUnitSeconds>('hours');
  const [earliest,setEarliest]=useState('');
  const customHelp=useId();
  const scheduleHelp=useId();
  function refreshEarliest(){
    const date=new Date(Date.now()+60_000);
    setEarliest(formatLocalMinute(date));
  }
  return <div className="min-w-0 space-y-3 rounded-xl border border-[#006BB6]/50 bg-zinc-950/60 p-3 sm:col-span-2">
    <fieldset className="min-w-0 space-y-2">
      <legend className="font-semibold">Bid duration</legend>
      <input type="hidden" name="duration_seconds" value={selected}/>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Bid duration presets">
        {auctionDurationPresets.map(option=><button type="button" key={option.seconds} aria-pressed={selected===option.seconds}
          className={'min-h-11 !rounded-full '+(selected===option.seconds?'primary':'')}
          onClick={()=>setSelected(option.seconds)}>{option.label}</button>)}
        <button type="button" aria-pressed={selected==='custom'} className={'min-h-11 !rounded-full '+(selected==='custom'?'primary':'')}
          onClick={()=>setSelected('custom')}>Custom</button>
      </div>
      {selected==='custom'&&<div className="grid min-w-0 grid-cols-2 gap-2">
        <label className="min-w-0">Custom duration
          <input name="auction_custom_duration" type="number" inputMode="numeric" min={unit==='seconds'?30:1}
            max={604800/auctionDurationUnitSeconds[unit]} step="1" aria-describedby={customHelp} required/>
        </label>
        <label className="min-w-0">Unit
          <select name="auction_custom_unit" value={unit} onChange={e=>setUnit(e.currentTarget.value as keyof typeof auctionDurationUnitSeconds)}>
            {Object.keys(auctionDurationUnitSeconds).map(value=><option key={value} value={value}>
              {value[0].toUpperCase()+value.slice(1)}
            </option>)}
          </select>
        </label>
        <p id={customHelp} className="muted col-span-2 text-xs">30 seconds to 7 days.</p>
      </div>}
    </fieldset>
    <div className="min-w-0 space-y-2">
      <label className="flex min-h-11 cursor-pointer items-center gap-2">
        <input className="!w-auto" name="schedule_auction" type="checkbox" checked={scheduled}
          onChange={e=>{onSchedule(e.currentTarget.checked);if(e.currentTarget.checked)refreshEarliest();}}/>
        Schedule for later (optional)
      </label>
      {scheduled&&<label className="min-w-0">Open bidding on
        <input name="auction_publish_local" type="datetime-local" step="60" min={earliest} className="block w-full min-w-0 max-w-full"
          aria-describedby={scheduleHelp} required/>
        <span id={scheduleHelp} className="muted text-xs">Uses this device’s local time. The countdown starts when bidding opens.</span>
      </label>}
    </div>
  </div>;
}
