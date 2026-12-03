import InnerBrandSurface from '@/components/InnerBrandSurface';
import LoginForm from './LoginForm';

export default async function Login({searchParams}:PageProps<'/login'>){
  const params=await searchParams;
  const hasLinkError=params.error!==undefined;
  const resetDone=params.reset==='success';
  const startRecovery=params.forgot==='1';
  return <InnerBrandSurface showLogo className="mx-auto max-w-xl space-y-6 px-4 py-6 sm:px-8 sm:py-8">
    <LoginForm key={String(hasLinkError)+String(startRecovery)+String(resetDone)}
      hasLinkError={hasLinkError} startRecovery={startRecovery} resetDone={resetDone}/>
  </InnerBrandSurface>;
}
