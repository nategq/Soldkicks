import InnerBrandSurface from '@/components/InnerBrandSurface';
import LoginForm from './LoginForm';

export default async function Login({searchParams}:PageProps<'/login'>){
  const hasLinkError=(await searchParams).error!==undefined;
  return <InnerBrandSurface showLogo className="mx-auto max-w-xl space-y-6 px-4 py-6 sm:px-8 sm:py-8">
    <LoginForm key={String(hasLinkError)} hasLinkError={hasLinkError}/>
  </InnerBrandSurface>;
}
