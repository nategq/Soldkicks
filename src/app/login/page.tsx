import Image from 'next/image';
import LoginForm from './LoginForm';

export default async function Login({searchParams}:PageProps<'/login'>){
  const hasLinkError=(await searchParams).error!==undefined;
  return <div className="mx-auto max-w-xl space-y-6 rounded-3xl bg-white px-4 py-6 sm:px-8 sm:py-8">
    <div className="flex justify-center">
      <Image src="/sold-kicks-mark.webp" alt="SoldKicks" width={540} height={272} unoptimized
        className="h-auto w-full max-w-[18rem] sm:max-w-[22rem]" />
    </div>
    <LoginForm key={String(hasLinkError)} hasLinkError={hasLinkError}/>
  </div>;
}
