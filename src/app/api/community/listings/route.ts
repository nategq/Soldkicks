import {communityHandler,ownCommunityListings} from '@/lib/community-server';

export const GET=(request:Request)=>communityHandler(request,async(client,user)=>({listings:await ownCommunityListings(client,user)}));
