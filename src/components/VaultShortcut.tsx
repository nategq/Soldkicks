import Link from 'next/link';
import {db} from '@/lib/server';
import {vaultEnvironmentEnabled} from '@/lib/purchased-sneaker-vault';

export default async function VaultShortcut(){
  if(!vaultEnvironmentEnabled())return null;
  const {data,error}=await (await db()).rpc('purchased_sneaker_vault_ready');
  if(error||data!==true)return null;
  return <div className="flex justify-end"><Link href="/profile/sneaker-vault" className="button min-h-11 text-sm">Purchased Sneakers Vault</Link></div>;
}
