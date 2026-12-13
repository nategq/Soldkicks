import {readOrdinaryStorefrontProtectedPreviewFromSandbox} from '@/lib/ordinary-storefront-preview-attestation';
import {handleOrdinaryStorefrontRehearsalPost} from '@/lib/ordinary-storefront-rehearsal-route';
import {stageOrdinaryScheduledStorefrontListing} from '@/lib/ordinary-storefront-schedule-adapter';
import {ordinaryStorefrontSignedPreviewPort} from '@/lib/ordinary-storefront-signed-bridge';

export const runtime = 'nodejs';

// No existing public listing or payment route is changed. This path stays
// 404 outside the exact opted-in, independently attested Sandbox artifact.
export function POST(request:Request) {
  return handleOrdinaryStorefrontRehearsalPost(request,process.env,readOrdinaryStorefrontProtectedPreviewFromSandbox,
    (raw,origin,proof) => stageOrdinaryScheduledStorefrontListing(process.env,{method:'POST',origin,raw},
      ordinaryStorefrontSignedPreviewPort(async()=>proof)));
}
