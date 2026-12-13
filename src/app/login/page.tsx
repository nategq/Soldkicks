import InnerBrandSurface from '@/components/InnerBrandSurface';
import LoginForm from './LoginForm';
import {ordinarySellerReturnPath} from '@/lib/ordinary-seller-signin';
import {ordinarySettings} from '@/lib/ordinary-buy-now-runtime';

export default async function Login({searchParams}:PageProps<'/login'>){
  const params=await searchParams;
  const hasLinkError=params.error!==undefined;
  const resetDone=params.reset==='success';
  const startRecovery=params.forgot==='1';
  const buyNowSellerEntry=Boolean(ordinarySellerReturnPath(params.entry)&&ordinarySettings());
  return <InnerBrandSurface showLogo className="mx-auto max-w-xl space-y-6 px-4 py-6 sm:px-8 sm:py-8">
    <LoginForm key={String(hasLinkError)+String(startRecovery)+String(resetDone)+String(buyNowSellerEntry)}
      hasLinkError={hasLinkError} startRecovery={startRecovery} resetDone={resetDone} buyNowSellerEntry={buyNowSellerEntry}/>
  </InnerBrandSurface>;
}
