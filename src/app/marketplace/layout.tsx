import type {Metadata} from 'next';
import {appShareTitle,appShareDescription,appShareImage,marketplaceHomeUrl} from '@/lib/app-sharing';
import type {ReactNode} from 'react';
import InnerBrandSurface from '@/components/InnerBrandSurface';

const marketplaceUrl=marketplaceHomeUrl+'/marketplace';
export const metadata:Metadata={
  title:{absolute:appShareTitle},description:appShareDescription,
  alternates:{canonical:marketplaceUrl},
  openGraph:{url:marketplaceUrl,siteName:'SoldKicks',type:'website',title:appShareTitle,description:appShareDescription,images:[appShareImage]},
};

export default function Layout({children}:{children:ReactNode}){
  return <InnerBrandSurface watermark={false} className="p-3 sm:p-6">{children}</InnerBrandSurface>;
}
