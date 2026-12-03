import {dropWatchFeed} from '@/lib/dropwatch-feed';

export const dynamic='force-dynamic';
export function GET(request:Request){return dropWatchFeed(request,'json');}
