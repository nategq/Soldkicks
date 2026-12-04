import type {MarketplaceNotice} from './marketplace-notification-policy';

export const restrictionDurations=['1h','24h','7d','1mo','1yr','permanent'] as const;
export type RestrictionDuration=(typeof restrictionDurations)[number];
export const restrictionScopes=['live','trade','account'] as const;
export type RestrictionScope=(typeof restrictionScopes)[number];
export type RestrictionStatus={active:boolean;startedAt:string|null;expiresAt:string|null;permanent:boolean};
export type RestrictionState=Record<RestrictionScope,RestrictionStatus>;
export const durationLabels:Record<RestrictionDuration,string>={
  '1h':'1 Hour','24h':'24 Hours','7d':'7 Days','1mo':'1 Month','1yr':'1 Year',permanent:'Permanent',
};
export const scopeLabels:Record<RestrictionScope,string>={live:'Live Privileges',trade:'Listing/Bidding',account:'Full Site Ban'};

export type ModerationNoticeRow={
  audit_id:string;kind:'hide_listing'|'force_end'|'warn_live'|'set_timed_restriction'|'suspend_live'|'ban_account';
  reason:string;restriction:RestrictionScope|null;duration:RestrictionDuration|null;expires_at:string|null;
};

export function moderationNoticeCopy(row:ModerationNoticeRow){
  const reason='Reason: '+row.reason;
  if(row.kind==='hide_listing')return {title:'Your SoldKicks listing was removed',
    message:'An administrator removed your listing because it may violate the SoldKicks Terms of Service or our rules about prohibited or off-topic content. '+reason};
  if(row.kind==='force_end')return {title:'Your SoldKicks Live Room was ended',
    message:'An administrator ended your broadcast because it may violate the SoldKicks Terms of Service or our rules about prohibited or off-topic content. '+reason};
  if(row.kind==='warn_live')return {title:'Official SoldKicks Live Room warning',
    message:'An administrator issued a warning about your Live Room. Please review the SoldKicks Terms of Service and Live Room rules. '+reason};
  const scope=row.restriction?scopeLabels[row.restriction]:'Account';
  const duration=row.duration?durationLabels[row.duration]:'See account status';
  const expires=row.expires_at?new Date(row.expires_at):null;
  const expiry=expires&&Number.isFinite(expires.getTime())?' Until '+expires.toUTCString()+'.':'';
  return {title:'Your SoldKicks account has a restriction',
    message:scope+'. Duration: '+duration+'.'+expiry+' '+reason};
}

export function moderationMarketplaceEmail(row:ModerationNoticeRow&{user_id:string}):MarketplaceNotice{
  const {title,message}=moderationNoticeCopy(row);
  return {userId:row.user_id,kind:'moderation-'+row.kind,eventId:row.audit_id,title,subject:title,message,
    href:'/profile?view=notices',cta:'View your account notices',secondaryHref:'/terms',secondaryCta:'Read SoldKicks Terms'};
}
