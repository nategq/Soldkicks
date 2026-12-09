import {liveAuctionBrowserConfigured} from './soldkicks-multi-seller-auction-live-browser.mjs';
import {openSellerLiveScope} from './soldkicks-open-seller-onboarding.mjs';

/** @param {{env?:NodeJS.ProcessEnv, readControls:(sha:string|null)=>Promise<unknown>}} options */
export async function readMultiSellerLaunchStatus({env=process.env,readControls}) {
  const closed={sellerOnboarding:false,liveAuctions:false};
  const sellerConfigured=Boolean(openSellerLiveScope(env));
  const liveConfigured=liveAuctionBrowserConfigured(env);
  if(!sellerConfigured&&!liveConfigured)return closed;

  try{
    const status=await readControls(env.VERCEL_GIT_COMMIT_SHA??null);
    const controls=/** @type {{sellerOnboarding?:boolean,liveAuctions?:boolean}|null} */ (status);
    return {
      sellerOnboarding:sellerConfigured&&controls?.sellerOnboarding===true,
      liveAuctions:liveConfigured&&controls?.liveAuctions===true,
    };
  }catch{return closed;}
}
