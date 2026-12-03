import type {ReactNode} from 'react';
import InnerBrandSurface from '@/components/InnerBrandSurface';

export default function Layout({children}:{children:ReactNode}){
  return <InnerBrandSurface watermark={false} className="p-3 sm:p-6">{children}</InnerBrandSurface>;
}
