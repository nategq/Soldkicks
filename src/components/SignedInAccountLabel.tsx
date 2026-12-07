import type {SignedInAccount} from '@/lib/signed-in-account';

export default function SignedInAccountLabel({account}:{account:SignedInAccount|null}){
  if(!account)return null;
  return <p className="min-w-0 max-w-full break-all text-sm text-zinc-300">
    <span>Signed in as </span><strong className="font-semibold text-white">{account.email}</strong>
    {' · '}<span className={account.verified?'text-sky-300':'text-orange-300'}>{account.verified?'Email verified':'Email not verified'}</span>
  </p>;
}
