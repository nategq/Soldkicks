import {viewer} from '@/lib/server';
import {privateAccountResponse} from '@/lib/signed-in-account';

export const dynamic='force-dynamic';

export async function GET(request:Request){
  return privateAccountResponse(request,viewer);
}
