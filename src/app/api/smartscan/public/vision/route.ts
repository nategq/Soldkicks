import {createHmac} from 'node:crypto';
import {z} from 'zod';
import {endpoint,RequestError,viewer} from '@/lib/server';
import {issueScanToken,readScanToken} from '@/lib/public-smartscan';
import {publicScanRequest} from '@/lib/public-smartscan-request';
import {scanCatalogFields,showScanEntry} from '@/lib/public-smartscan-entry';
import {findDropWatchRelease} from '@/lib/dropwatch-matches';
import {recognize} from '@/lib/smartscan-gemini';
import {paidVisionConfig,paidVisionConsent,paidVisionGeneration,paidVisionIpKey,paidVisionMediaResolution,paidVisionModel,paidVisionSessionKey,sanitizePaidVisionFrame} from '@/lib/smartscan-paid-vision';
import {guestVisionEnabled,validVisionFrame,visionMaxBytes,visionModels} from '@/lib/smartscan-vision-policy';

const maxBase64=Math.ceil(visionMaxBytes/3)*4;
const input=z.object({
  token:z.string().min(10).max(1000),
  consent:z.union([z.literal('us-adult-shoe-only-v1'),z.literal(paidVisionConsent)]),
  frame:z.string().max(maxBase64).regex(/^[A-Za-z0-9+/]+={0,2}$/),
}).strict();

export const POST=endpoint(async request=>{
  const paid=paidVisionConfig(request);
  if(!paid&&!guestVisionEnabled(request))throw new RequestError('Optional AI is unavailable. Keep scanning or search the catalog.',503);
  const {client,key,secret,payload}=await publicScanRequest(request,'lookup',maxBase64+2048);
  const {token,frame,consent}=input.parse(payload);
  if((paid?paidVisionConsent:'us-adult-shoe-only-v1')!==consent)
    throw new RequestError('Confirm the crop and consent before using AI.',400);
  const user=paid?await viewer():null;
  const actor=user?.email_confirmed_at&&user.is_anonymous===false?user.id:null;
  if(paid&&!actor)throw new RequestError('Optional AI is unavailable for this account.',403);
  const ipKey=paid&&actor?paidVisionIpKey(secret,paid.ip):null;
  const sessionKey=actor&&ipKey?paidVisionSessionKey(secret,actor,ipKey):key;
  const session=readScanToken(secret,token,sessionKey);
  if(!session||session.catalogId||session.exact)throw new RequestError('This scan expired. Reopen the camera.',409);
  if(!validVisionFrame(frame))throw new RequestError('The camera frame could not be read.',400);
  const hash=createHmac('sha256',secret).update(Buffer.from(frame,'base64')).digest('base64url');
  const identity={p_client:key,p_session:session.id,p_frame:hash};
  const proof=issueScanToken(secret,key,null,false);
  const noMatch=()=>({matches:[],verificationToken:proof});
  async function forCatalog(id:string){
    const {data:row}=await client.from('sneaker_catalog').select(scanCatalogFields).eq('review_status','approved').eq('id',id).maybeSingle();
    if(!row)return noMatch();
    const releaseId=await findDropWatchRelease(client,row.brand,row.style_code).catch(()=>undefined);
    return {matches:[{...showScanEntry(client,row),...(releaseId?{releaseId}:{})}],confidence:'possible',
      verificationToken:issueScanToken(secret,key,row.id,false)};
  }
  if(paid&&actor&&ipKey){
    const sanitized=await sanitizePaidVisionFrame(frame);
    if(!sanitized)throw new RequestError('The approved crop could not be read.',400);
    if(request.signal.aborted)throw new RequestError('Scan was canceled.',400);
    const reserve=await client.rpc('soldkicks_smartscan_reserve_paid_vision',{p_user:actor,p_ip:ipKey,p_session:session.id});
    if(reserve.error)throw new RequestError('Optional AI is temporarily unavailable. Local scanning still works.',503);
    if(reserve.data!==true)throw new RequestError('Optional AI is unavailable for this scan. Try the catalog.',429);
    try{
      const suggestion=await recognize({image:{mimeType:'image/jpeg',data:sanitized}},paid.key,
        {models:[paidVisionModel],generationCaps:paidVisionGeneration,mediaResolution:paidVisionMediaResolution,signal:request.signal});
      if(!suggestion?.model)return noMatch();
      // An uncataloged prediction is a suggestion, not evidence of a style code or MSRP.
      return {matches:[{id:session.id,brand:suggestion.brand,model:suggestion.model,colorway:suggestion.colorway,
        styleCode:null,retailPrice:null,description:null,source:'gemini'}],confidence:'possible',verificationToken:proof};
    }catch{
      throw new RequestError('Optional AI could not check this frame. Local scanning is still available.',503);
    }
  }

  const cached=await client.rpc('smartscan_vision_cached_result',identity);
  if(cached.error)throw new RequestError('Optional AI is temporarily unavailable. Local scanning remains available.',503);
  if(cached.data?.length){
    const approved=cached.data[0].catalog_id;
    return approved?forCatalog(approved):noMatch();
  }
  const admit=await client.rpc('public_smartscan_vision_admit',identity);
  if(admit.error)throw new RequestError('Optional AI is temporarily unavailable.',503);
  if(admit.data!==true)throw new RequestError('Optional AI reached its limit. Local scanning is still available.',429);
  try{
    const suggestion=await recognize({image:{mimeType:'image/jpeg',data:frame}},process.env.SMARTSCAN_PREVIEW_GEMINI_KEY!,
      {models:visionModels,signal:AbortSignal.any([request.signal,AbortSignal.timeout(11_000)])});
    if(!suggestion?.model){
      await client.rpc('smartscan_vision_save_result',{...identity,p_catalog:null});
      return noMatch();
    }
    if(suggestion.styleCode){
      const {data}=await client.from('sneaker_catalog').select('id').eq('review_status','approved')
        .ilike('style_code',suggestion.styleCode.replaceAll('_','\\_')).limit(2);
      if(data?.length===1){
        await client.rpc('smartscan_vision_save_result',{...identity,p_catalog:data[0].id});
        return forCatalog(data[0].id);
      }
    }
    // Do not persist provider output without a verified catalog identity.
    return {matches:[{id:session.id,brand:suggestion.brand,model:suggestion.model,colorway:suggestion.colorway,
      styleCode:null,retailPrice:null,description:null,source:'gemini'}],confidence:'possible',verificationToken:proof};
  }catch{
    throw new RequestError('Optional AI could not check this frame. Local scanning is still available.',503);
  }
},true);
