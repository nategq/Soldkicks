import {z} from 'zod';
import {endpoint,RequestError} from '@/lib/server';
import {readCommunityScanToken,smartScanCommunityEnabled} from '@/lib/smartscan-community';
import {publicScanRequest} from '@/lib/public-smartscan-request';
import {normalizeScanSizeTag,scanSizeTagPattern} from '@/lib/smartscan-size';
import {styleCodePattern} from '@/lib/smartscan';
const input=z.object({
  token:z.string().min(10).max(1000),action:z.enum(['approve','reject','edit']),
  catalogId:z.uuid().optional(),
  model:z.string().trim().min(1).max(100).optional(),
  styleCode:z.string().trim().regex(styleCodePattern).optional(),
  sizeTag:z.string().max(20).transform(normalizeScanSizeTag).refine(value=>scanSizeTagPattern.test(value)).optional(),
}).strict();
export const POST=endpoint(async request=>{
  const {client,key,secret,payload}=await publicScanRequest(request,'feedback',2048);
  const {token,action,catalogId,model,styleCode,sizeTag}=input.parse(payload);
  const claim=readCommunityScanToken(secret,token,key);
  if(!claim)throw new RequestError('That scan expired. Scan again to send feedback.',409);
  if((action==='approve'||action==='reject')&&(!claim.catalogId||(catalogId&&catalogId!==claim.catalogId)||model||styleCode||sizeTag))
    throw new RequestError('Respond to the displayed match or edit it instead.',409);
  if(action==='edit'&&!catalogId&&!model&&!styleCode)
    throw new RequestError('Choose or enter a different sneaker.',400);
  const learning=smartScanCommunityEnabled();
  if(action==='reject'&&!learning)return {status:'rejected'};
  const parameters={
    p_scan:claim.id,p_client:key,p_action:action,p_original:claim.catalogId,p_exact:claim.exact,
    p_selected:catalogId??null,p_model:catalogId?null:model??null,p_style:catalogId?null:styleCode??null,p_size:sizeTag??null,
  };
  const response=learning
    ?await client.rpc('smartscan_record_learning_feedback',{...parameters,p_bands:claim.bands})
    :await client.rpc('public_smartscan_feedback_with_size',parameters);
  // Preserve approvals/edits when the separately deployed additive SQL is absent.
  const {data,error}=response.error?.code==='PGRST202'&&learning&&action!=='reject'
    ?await client.rpc('public_smartscan_feedback_with_size',parameters):response;
  if(error)throw error;
  if(data==='full')throw new RequestError('The review queue is full. Try again later.',429);
  if(data!=='confirmed'&&data!=='queued'&&data!=='rejected')throw new RequestError('That match is no longer available. Scan again.',409);
  return {status:data};
},true);
