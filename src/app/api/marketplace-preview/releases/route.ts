import {previewCarrierConfig,validReleaseWorkerAuth} from '@/lib/marketplace-preview-carrier';
import {releaseCarrierAttestedPreviewOrders} from '@/lib/marketplace-preview-release';

export const dynamic='force-dynamic';
export const maxDuration=60;
const headers={'Cache-Control':'no-store'};

export async function POST(request:Request){
  const configuration=previewCarrierConfig(process.env);
  if(!configuration)return Response.json({enabled:false},{status:404,headers});
  if(!validReleaseWorkerAuth(configuration.workerSecret,request.headers.get('authorization'))){
    return Response.json({error:'Unauthorized'},{status:401,headers});
  }
  try{return Response.json(await releaseCarrierAttestedPreviewOrders(configuration),{headers});}
  catch{return Response.json({error:'Sandbox worker could not start; all funds remain on hold'},{status:503,headers});}
}
