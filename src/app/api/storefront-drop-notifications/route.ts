import {endpoint} from '@/lib/server';
import {readStorefrontDropInbox} from '@/lib/storefront-drop-worker';

export const GET=endpoint(async()=>({items:await readStorefrontDropInbox()}));
