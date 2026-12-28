import {z} from 'zod';
import {admin,endpoint,origin,RequestError,stripe,viewer} from '@/lib/server';
import {orderGroupCheckoutGate} from '@/lib/order-group.mjs';
import {executeOrderGroupReservation} from '@/lib/order-group-reservation.mjs';
import {OrderGroupCheckoutError,runOrderGroupCheckout} from '@/lib/order-group-checkout.mjs';

// Multi-seller bag checkout, behind the order-group gate. The gate is
// closed by default and can only report open for non-production test mode
// (ORDER_GROUP_CHECKOUT_ENABLED=test + STRIPE_MODE=test); production and
// live mode are hard refusals, so this route is a 404 in production today.
// Even in test mode the durable reservation RPC must be mounted with
// controls.intake_open=true before anything can reserve -- the SQL
// candidate ships intake_open=false and is not applied by this route.
// Prices/sellers/destinations are loaded server-side; the request carries
// listing ids, the retry group id and the ship-to only.
const schema=z.object({
  groupId:z.uuid(),
  items:z.array(z.object({
    listingId:z.uuid(),
    quantity:z.literal(1).optional(),
  }).strict()).min(1).max(20),
  shipTo:z.object({
    name:z.string().trim().min(1).max(120).optional(),
    address:z.object({
      line1:z.string().trim().min(1).max(200).optional(),
      line2:z.string().trim().max(200).optional(),
      city:z.string().trim().min(1).max(100).optional(),
      state:z.string().trim().length(2),
      postal_code:z.string().trim().min(3).max(10),
      country:z.literal('US'),
    }).strict(),
  }).strict(),
}).strict();

export const POST=endpoint(async request=>{
  // Gate first: closed means 404 with no body parsing, DB or Stripe I/O.
  if(!orderGroupCheckoutGate(process.env).open)throw new RequestError('Not found',404);
  const user=await viewer();
  if(!user||user.is_anonymous||!user.email_confirmed_at){
    throw new RequestError('Log in with a confirmed email to check out.',401);
  }
  const input=schema.parse(await request.json());
  const client=admin();
  try{
    return await runOrderGroupCheckout({
      env:process.env,
      buyerId:user.id,
      input,
      now:Date.now(),
      origin:origin(),
      loadItems:async listingIds=>{
        const {data,error}=await client.from('sneaker_listings')
          .select('id,seller_id,brand,model_name,price_cents,is_official,is_dropship,listing_group_id')
          .in('id',listingIds).eq('listing_type','buy_now').eq('status','active')
          .is('moderated_at',null);
        if(error)throw error;
        const listings=(data??[]).filter(row=>!row.is_official&&!row.is_dropship&&!row.listing_group_id);
        const sellerIds=[...new Set(listings.map(row=>row.seller_id))];
        const bindings=sellerIds.length?await client.from('ordinary_buy_now_sellers')
          .select('user_id,stripe_account_id,ready,livemode')
          .in('user_id',sellerIds).eq('livemode',false).eq('ready',true):{data:[],error:null};
        if(bindings.error)throw bindings.error;
        const destinationBySeller=new Map((bindings.data??[])
          .map(row=>[row.user_id,row.stripe_account_id]));
        const byId=new Map(listings.map(row=>[row.id,row]));
        return listingIds.map(listingId=>{
          const row=byId.get(listingId);
          return {
            listingId,
            sellerId:row?.seller_id??'',
            destination:row?destinationBySeller.get(row.seller_id)??null:null,
            unitPriceCents:row?.price_cents??0,
            title:row?row.brand+' '+row.model_name:'Sneakers',
            available:Boolean(row),
          };
        });
      },
      reserve:(group,shipTo)=>executeOrderGroupReservation(
        {rpc:async(name,args)=>{const {data,error}=await client.rpc(name,args as never);return {data,error};}},
        process.env,group,shipTo),
      createSession:async checkout=>{
        const session=await stripe().checkout.sessions.create(
          checkout.params as never,
          {stripeAccount:checkout.stripeAccount,idempotencyKey:checkout.idempotencyKey},
        );
        return {url:session.url};
      },
    });
  }catch(error){
    if(error instanceof OrderGroupCheckoutError){
      throw new RequestError(error.message,error.status);
    }
    throw error;
  }
});
