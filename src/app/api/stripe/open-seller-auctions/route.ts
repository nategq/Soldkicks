import {buildOpenSellerOnboarding,openSellerOnboardingScope} from '../../../../lib/soldkicks-open-seller-onboarding.mjs';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const unavailable=buildOpenSellerOnboarding();
async function handle(request:Request){
  if(!openSellerOnboardingScope())return unavailable(request);
  try{
    const {hostedOpenSellerOnboarding}=await import('../../../../lib/soldkicks-open-seller-onboarding-runtime');
    return await hostedOpenSellerOnboarding()(request);
  }catch{return unavailable(request);}
}

export const GET=handle;
export const POST=handle;
