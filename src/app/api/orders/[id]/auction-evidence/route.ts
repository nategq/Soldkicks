import {getMultiSellerOrderEvidence} from '@/lib/soldkicks-multi-seller-order-evidence-http.mjs';
import {multiSellerOrderEvidenceRuntime} from '@/lib/soldkicks-multi-seller-order-evidence-runtime';

export const runtime='nodejs';
export const dynamic='force-dynamic';
export async function GET(request:Request,context:{params:Promise<{id:string}>}){
  const {id}=await context.params;
  return getMultiSellerOrderEvidence(request,id,multiSellerOrderEvidenceRuntime);
}
