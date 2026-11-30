import LoginForm from './LoginForm';

export default async function Login({searchParams}:PageProps<'/login'>){
  const hasLinkError=(await searchParams).error!==undefined;
  return <LoginForm key={String(hasLinkError)} hasLinkError={hasLinkError}/>;
}
