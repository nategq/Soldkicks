import {cache} from 'react';
import {db,viewer} from '@/lib/server';

export type FollowKind='release'|'brand'|'site';
export type DropWatchAlert={
  id:string;brand:string;model_name:string;release_at:string|null;release_date:string;
  status:string;changed:boolean;due:boolean;
};
type Follow={
  kind:FollowKind;target:string;followed_at:string;release:{brand:string;model_name:string}|null;
};

export function followTarget(kind:FollowKind,target:string){
  const value=target.trim().toLowerCase();
  if(kind==='site')return value==='soldkicks'?value:null;
  if(kind==='release')return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value)?value:null;
  return value.length>0&&value.length<=100&&!Array.from(value).some(char=>char.charCodeAt(0)<32||char.charCodeAt(0)===127)?value:null;
}

export const dropWatchViewer=cache(viewer);

export const loadDropWatchFollows=cache(async()=>{
  const user=await dropWatchViewer();
  if(!user||user.is_anonymous)return {signedIn:false,follows:[] as Follow[],unavailable:false};
  const client=await db();
  const {data,error}=await client.from('dropwatch_follows')
    .select('kind,target,followed_at,release:releases(brand,model_name)')
    .eq('user_id',user.id).order('followed_at',{ascending:false}).returns<Follow[]>();
  return {signedIn:true,follows:data??[],unavailable:Boolean(error)};
});

export const loadDropWatchAlerts=cache(async()=>{
  const user=await dropWatchViewer();
  if(!user||user.is_anonymous)return {alerts:[] as DropWatchAlert[],unavailable:false};
  const {data,error}=await (await db()).rpc('my_dropwatch_alerts');
  return {alerts:Array.isArray(data)?data as DropWatchAlert[]:[],unavailable:Boolean(error)};
});
