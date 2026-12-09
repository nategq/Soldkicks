import {hostedMultiSellerSandboxBrowser} from '@/lib/soldkicks-multi-seller-auction-sandbox-browser-runtime';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function handle(request:Request){return hostedMultiSellerSandboxBrowser().handle(request);}
export {handle as GET,handle as POST};
