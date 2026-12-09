import 'server-only';
import {admin} from './server';
import {readMultiSellerLaunchStatus} from './soldkicks-multi-seller-launch-status.mjs';

export function publicMultiSellerLaunchStatus(){
  return readMultiSellerLaunchStatus({async readControls(sha){
    const {data,error}=await admin().rpc('soldkicks_auction_read_multi_seller_launch_status',{p_deployment_sha:sha});
    return error?null:data;
  }});
}
