import {db} from '@/lib/server';
import {rotationShape,vaultEnvironmentEnabled} from '@/lib/purchased-sneaker-vault';

export default async function PurchasedSneakerRotation({ownerId}:{ownerId:string}){
  if(!vaultEnvironmentEnabled())return null;
  const {data,error}=await (await db()).rpc('public_purchased_sneaker_rotation',{p_owner:ownerId});
  const rotation=rotationShape.safeParse(data);
  if(error||!rotation.success||!rotation.data.length)return null;
  return <section aria-labelledby="purchased-rotation-title" className="panel space-y-3">
    <div><h2 id="purchased-rotation-title" className="text-base">Sneaker Rotation</h2><p className="muted text-sm">Part of this member’s collection. Display only, not for sale.</p></div>
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {rotation.data.map(pair=><li key={pair.pair_name} className="break-words rounded-lg border border-zinc-700 p-2 text-sm font-semibold">{pair.pair_name}</li>)}
    </ul>
  </section>;
}
