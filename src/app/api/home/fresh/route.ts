import {loadHomeFreshSellerPage} from '@/lib/home-fresh-server';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};
export async function GET(request:Request) {
  try{
    return Response.json({items:await loadHomeFreshSellerPage(request.signal)},{headers});
  }catch{
    return Response.json({error:'The Fresh on the Marketplace feed could not be loaded.'},{status:503,headers});
  }
}

