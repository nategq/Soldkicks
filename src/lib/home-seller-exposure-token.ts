import 'server-only';
import {issueExposureToken} from './home-seller-exposure-policy.mjs';

export function homeSellerExposureKey(env=process.env){
 const key=env.SOLDKICKS_HOME_SELLER_EXPOSURE_SECRET;
 return env.SOLDKICKS_HOME_SELLER_EXPOSURE==='enabled'&&typeof key==='string'&&/^[A-Za-z0-9_-]{43,128}$/.test(key)?key:null;
}
export function withHomeSellerExposureTokens<T extends {id:string;seller_id:string}>(rows:readonly T[]){
 const key=homeSellerExposureKey();
 return rows.map(row=>({...row,tracking_token:key?issueExposureToken(row.id,row.seller_id,key):null}));
}
