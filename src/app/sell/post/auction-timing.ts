export const auctionDurationPresets=[
  {label:'30s',seconds:30},
  {label:'1h',seconds:3600},
  {label:'5h',seconds:18000},
  {label:'24h',seconds:86400},
  {label:'7d',seconds:604800},
] as const;
export const auctionDurationUnitSeconds={seconds:1,minutes:60,hours:3600,days:86400} as const;

type TimingPayload={duration_seconds:number;publish_at?:string};
type TimingResult={payload:TimingPayload;error?:never}|{error:string;payload?:never};

export function readAuctionTiming(form:FormData,now=new Date()):TimingResult{
  const duration=String(form.get('duration_seconds')??'');
  let seconds=Number(duration);
  if(duration==='custom'){
    const unit=String(form.get('auction_custom_unit')??'');
    const amount=Number(form.get('auction_custom_duration'));
    seconds=Object.hasOwn(auctionDurationUnitSeconds,unit)&&Number.isInteger(amount)?amount*auctionDurationUnitSeconds[unit as keyof typeof auctionDurationUnitSeconds]:NaN;
  }
  if(!Number.isInteger(seconds)||seconds<30||seconds>604800) return {error:'Choose a bidding duration from 30 seconds to 7 days.'};
  if(!form.has('schedule_auction')) return {payload:{duration_seconds:seconds}};

  const local=String(form.get('auction_publish_local')??'');
  const date=new Date(local);
  const valid=Number.isFinite(date.getTime())&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local);
  if(!valid||formatLocalMinute(date)!==local||date.getTime()<=now.getTime()){
    return {error:'Choose a valid future date and time to open bidding.'};
  }
  return {payload:{duration_seconds:seconds,publish_at:date.toISOString()}};
}

export function formatLocalMinute(date:Date){
  const pad=(value:number)=>String(value).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
