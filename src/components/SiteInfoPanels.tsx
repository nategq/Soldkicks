import About from '@/app/about/content';
import AuctionRules from '@/app/auction-rules/content';
import Authenticity from '@/app/authenticity/content';
import BuyerProtection from '@/app/buyer-protection/content';
import CommunityGuidelines from '@/app/community-guidelines/content';
import Contact from '@/app/contact/page';
import FAQ from '@/app/faq/content';
import Policies from '@/app/policies/page';
import Privacy from '@/app/privacy/content';
import SellerAgreement from '@/app/seller-agreement/content';
import SellerGuide from '@/app/seller-guide/content';
import Terms from '@/app/terms/content';
import GetApp from '@/app/get-app/content';
import InfoDrawer from './InfoDrawer';

export default function SiteInfoPanels(){
  return <InfoDrawer panels={{
    '/about':<About/>,
    '/auction-rules':<AuctionRules/>,
    '/authenticity':<Authenticity/>,
    '/buyer-protection':<BuyerProtection/>,
    '/community-guidelines':<CommunityGuidelines/>,
    '/contact':<Contact/>,
    '/faq':<FAQ inDrawer/>,
    '/get-app':<GetApp/>,
    '/policies':<Policies/>,
    '/privacy':<Privacy/>,
    '/seller-agreement':<SellerAgreement/>,
    '/seller-guide':<SellerGuide inDrawer/>,
    '/terms':<Terms/>,
  }}/>;
}
