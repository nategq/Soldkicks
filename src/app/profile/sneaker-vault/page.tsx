import Image from 'next/image';
import Link from 'next/link';
import {notFound,redirect} from 'next/navigation';
import {db,viewer} from '@/lib/server';
import {vaultPhotoUrl,vaultEnvironmentEnabled,vaultShape} from '@/lib/purchased-sneaker-vault';
import {setVaultVisibility,setVaultPair} from './actions';

export const dynamic='force-dynamic';
export const metadata={title:'Purchased Sneakers Vault',robots:{index:false,follow:false}};

export default async function PurchasedSneakerVault({searchParams}:{searchParams:Promise<{saved?:string}>}){
  if(!vaultEnvironmentEnabled())notFound();
  if(!await viewer())redirect('/login');
  const [{saved},result]=await Promise.all([
    searchParams,(await db()).rpc('my_purchased_sneaker_vault'),
  ]);
  if(result.error?.code==='PGRST202'||(!result.error&&result.data===null))notFound();
  const parsed=vaultShape.safeParse(result.data);
  const vault=parsed.success?parsed.data:null;
  return <section className="mx-auto max-w-3xl space-y-4" aria-labelledby="vault-title">
    <Link href="/profile" className="inline-flex min-h-11 items-center text-sm underline">Back to Buyer Studio</Link>
    <h1 id="vault-title">Purchased Sneakers Vault</h1>
    <p className="muted">Your delivered SoldKicks pairs are private by default. Pick up to 12 pairs to show in your public Rotation on your @handle profile. Order details always stay private.</p>
    {saved==='1'&&<p role="status">Your Rotation settings are saved.</p>}
    {saved==='0'&&<p role="alert">That change couldn’t be saved. Check that the pair is eligible and that you haven’t reached the 12-pair limit.</p>}
    {result.error||!vault?<p className="panel">Your Vault is temporarily unavailable.</p>:<>
      <div className="panel flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="text-base">Public Rotation</h2><p className="muted text-sm">{vault.public?'Only your selected pairs are visible.':'Hidden from everyone else.'}</p></div>
        <form action={setVaultVisibility.bind(null,!vault.public)}>
          <button type="submit" className="button min-h-11">{vault.public?'Make Rotation private':'Show selected pairs publicly'}</button>
        </form>
      </div>
      {vault.pairs.length?<ul className="panel divide-y divide-zinc-800">
        {vault.pairs.map(pair=>{
          const image=vaultPhotoUrl(pair.photo_path);
          return <li key={pair.order_id} className="flex flex-wrap items-center gap-3 py-3">
            {image&&<Image src={image} width={48} height={48} unoptimized alt="" className="size-12 rounded-md object-cover"/>}
            <div className="min-w-0 flex-1 break-words text-sm">
              <p className="font-semibold">{pair.pair_name}</p>
              {pair.shoe_size!=null&&<p className="muted">{pair.sizing_system} {pair.shoe_size}</p>}
            </div>
            <form action={setVaultPair.bind(null,pair.order_id,!pair.selected)}>
              <button type="submit" className="button min-h-11 text-sm" aria-label={(pair.selected?'Remove from':'Add to')+' Rotation: '+pair.pair_name}>{pair.selected?'Remove from Rotation':'Add to Rotation'}</button>
            </form>
          </li>;
        })}
      </ul>:<p className="panel muted">Your eligible purchases will show up after delivery.</p>}
    </>}
  </section>;
}
