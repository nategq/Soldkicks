import Link from 'next/link';
import type {ReactNode} from 'react';
import {userPreviewDirectoryContext,userPreviewHref} from '@/lib/admin-user-preview-policy';
import {activityPageSize,directoryPage,directoryPageSize,directoryRole,directoryUser,loadAdminUserActivity,loadAdminUsers,
  type AdminDirectoryUser,type DirectoryRole} from '@/lib/admin-users-directory';

export type AdminDirectoryParams={
  directoryRole?:string;directoryPage?:string;directoryUser?:string;listingPage?:string;bidPage?:string;roomPage?:string;
};
type PageKey='directoryPage'|'listingPage'|'bidPage'|'roomPage';
const dollars=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const date=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'UTC'});
const button='button inline-flex min-h-11 items-center justify-center';

function href(params:AdminDirectoryParams,anchor='users'){
  const query=new URLSearchParams({tab:'users'});
  for(const [key,value] of Object.entries(params))if(value)query.set(key,value);
  return '/admin?'+query.toString()+'#'+anchor;
}

function money(cents:number){return dollars.format(cents/100);}
function time(timestamp:string){return <time dateTime={timestamp}>{date.format(new Date(timestamp))}</time>;}
function payout(status:AdminDirectoryUser['payout_status']){
  switch(status){
    case 'linked-verified':return 'Stripe linked · seller verified in SoldKicks';
    case 'linked-unverified':return 'Stripe linked · verification not recorded';
    case 'sandbox-only':return 'Stripe Sandbox Preview only';
    default:return 'No Stripe account linked';
  }
}
function role(user:AdminDirectoryUser){return user.seller_role?(user.buyer_role?'Seller and buyer':'Seller'):'Buyer';}
function value(net:number,count:number,incomplete:number){return count>0&&count===incomplete?'Not yet known':money(net);}

function Earnings({user,mode='all',breakdown=false}:{user:AdminDirectoryUser;mode?:DirectoryRole;breakdown?:boolean}){
  return <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
    {user.seller_role&&mode!=='buyers'&&<div className="min-w-0">
      <dt className="muted">Est. seller proceeds</dt>
      <dd className="text-lg font-bold tabular-nums">{value(user.seller_proceeds_cents,user.seller_orders,user.seller_incomplete)}</dd>
      {breakdown&&<dd className="muted">Gross sales {money(user.seller_gross_cents)} · Recorded marketplace fees {money(user.platform_fee_cents)}</dd>}
      {user.seller_incomplete>0&&<dd className="text-amber-300">{user.seller_incomplete} order{user.seller_incomplete===1?'':'s'} excluded from proceeds</dd>}
    </div>}
    {(user.buyer_role||breakdown)&&mode!=='sellers'&&<div className="min-w-0">
      <dt className="muted">Recorded buyer spend</dt>
      <dd className="text-lg font-bold tabular-nums">{value(user.buyer_spend_cents,user.buyer_orders,user.buyer_incomplete)}</dd>
      {breakdown&&<dd className="muted">Gross paid {money(user.buyer_gross_cents)} · Includes eligible Official orders</dd>}
      {user.buyer_incomplete>0&&<dd className="text-amber-300">{user.buyer_incomplete} order{user.buyer_incomplete===1?'':'s'} excluded from spend</dd>}
    </div>}
  </dl>;
}

function Pagination({label,params,keyName,page,next,anchor}:{label:string;params:AdminDirectoryParams;keyName:PageKey;page:number;next:boolean;anchor:string}){
  if(page===1&&!next)return null;
  return <nav aria-label={label+' pagination'} className="flex flex-wrap items-center gap-2 text-sm">
    {page>1&&<Link className={button} prefetch={false} href={href({...params,[keyName]:String(page-1)},anchor)} aria-label={'Previous page of '+label.toLowerCase()}>Previous</Link>}
    <span className="muted">Page {page}</span>
    {next&&<Link className={button} prefetch={false} href={href({...params,[keyName]:String(page+1)},anchor)} aria-label={'Next page of '+label.toLowerCase()}>Next</Link>}
  </nav>;
}

export default async function AdminUsersEarningsDirectory({
  params,renderModeration,renderListingControl,
}:{
  params:AdminDirectoryParams;
  renderModeration?:(user:AdminDirectoryUser)=>ReactNode|Promise<ReactNode>;
  renderListingControl?:(id:string)=>ReactNode;
}){
  const mode=directoryRole(params.directoryRole), page=directoryPage(params.directoryPage);
  const selected=directoryUser(params.directoryUser);
  const keys={directoryRole:mode,directoryPage:String(page)};
  const {rows,total}=await loadAdminUsers(mode,page,selected);
  const explanation=<p className="muted text-sm">Totals use recorded live paid orders only. Pending and test payments do not count. Known Official refunds, including partial refunds, reduce buyer spend. Orders with uncertain refund details are excluded from net totals. Refunds or disputes outside SoldKicks may not be recorded. Seller proceeds are estimates, not Stripe balances or bank payouts.</p>;
  if(selected){
    const user=rows[0];
    const back=<Link prefetch={false} className={button} href={href(keys)}>← Back to Users &amp; Earnings</Link>;
    if(!user)return <section id="users" className="panel space-y-2">{back}<p role="status">User not found.</p></section>;
    const pages={listingPage:directoryPage(params.listingPage),bidPage:directoryPage(params.bidPage),roomPage:directoryPage(params.roomPage)};
    const activity=await loadAdminUserActivity(user.id,pages);
    const profileParams={...keys,directoryUser:user.id,listingPage:String(pages.listingPage),bidPage:String(pages.bidPage),roomPage:String(pages.roomPage)};
    return <section id="users" className="min-w-0 space-y-3" aria-label="Admin profile view">
      {back}
      <div className="panel min-w-0 space-y-2">
        <p className="muted text-sm">Admin Profile View</p>
        <h2 className="break-all">@{user.username}</h2>
        <p>{role(user)} · {user.account_verified?'Account verified':'Account not verified'}{user.seller_role?(user.seller_verified?' · Seller verified':' · Seller not verified'):''}</p>
        <Link prefetch={false} className={button} href={userPreviewHref(user.id,user.seller_role?'seller':'buyer',userPreviewDirectoryContext(mode,String(page)))}>View As User</Link>
        <p><span className="font-semibold">Stored payout status:</span> {payout(user.payout_status)}</p>
        <Earnings user={user} breakdown/>
        {explanation}
      </div>
      {renderModeration&&await renderModeration(user)}
      <section id="directory-listings" className="panel scroll-mt-28 space-y-3">
        <h3 className="font-bold">Active &amp; Past Listings</h3>
        {!activity.listings.length&&<p className="muted">No listings on this page.</p>}
        <ul className="divide-y divide-zinc-800">
          {activity.listings.slice(0,activityPageSize).map(item=><li key={item.id} className="grid min-w-0 gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_auto]">
            <div className="min-w-0">
              <p className="break-words font-medium">{item.brand} {item.model_name}</p>
              <p className="muted break-words text-sm">{item.moderated_at?'Removed by moderation':item.status} · {money(item.price_cents)} · {time(item.created_at)}{item.is_official?' · Official':''}</p>
            </div>
            {!item.moderated_at&&renderListingControl?.(item.id)}
          </li>)}
        </ul>
        <Pagination label="Listings" params={profileParams} keyName="listingPage" page={pages.listingPage} next={activity.listings.length>activityPageSize} anchor="directory-listings"/>
      </section>
      <section id="directory-bids" className="panel scroll-mt-28 space-y-3">
        <h3 className="font-bold">Bid History</h3>
        <p className="muted text-sm">Bid activity can include Preview. A bid isn’t a payment.</p>
        {!activity.bids.length&&<p className="muted">No bids on this page.</p>}
        <ul className="divide-y divide-zinc-800">{activity.bids.slice(0,activityPageSize).map(bid=>{
          const item=Array.isArray(bid.listing)?bid.listing[0]:bid.listing;
          return <li key={bid.id} className="break-words py-2">{item?item.brand+' '+item.model_name:'Listing unavailable'} · {money(bid.amount_cents)} · {time(bid.created_at)}</li>;
        })}</ul>
        <Pagination label="Bids" params={profileParams} keyName="bidPage" page={pages.bidPage} next={activity.bids.length>activityPageSize} anchor="directory-bids"/>
      </section>
      <section id="directory-live" className="panel scroll-mt-28 space-y-3">
        <h3 className="font-bold">Live Stream History</h3>
        {!activity.rooms.length&&<p className="muted">No live rooms on this page.</p>}
        <ul className="divide-y divide-zinc-800">{activity.rooms.slice(0,activityPageSize).map(room=>
          <li key={room.id} className="break-words py-2">{room.title} · {room.status} · {time(room.created_at)}</li>
        )}</ul>
        <Pagination label="Live rooms" params={profileParams} keyName="roomPage" page={pages.roomPage} next={activity.rooms.length>activityPageSize} anchor="directory-live"/>
      </section>
    </section>;
  }
  return <section id="users" className="panel min-w-0 space-y-4" aria-labelledby="users-and-earnings">
    <header>
      <h2 id="users-and-earnings">Users &amp; Earnings Directory</h2>
      <p className="muted text-sm">{total} {total===1?'account':'accounts'} · {mode==='buyers'?'Highest recorded spend':mode==='sellers'?'Highest estimated proceeds':'Highest proceeds for sellers and highest spend for buyers'} first</p>
    </header>
    <form action="/admin#users" className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="tab" value="users"/>
      <label className="grid min-w-0 gap-1">Filter users
        <select name="directoryRole" defaultValue={mode} className="min-h-11 max-w-56">
          <option value="all">All Users</option><option value="sellers">Sellers</option><option value="buyers">Buyers</option>
        </select>
      </label>
      <button type="submit" className="min-h-11">Apply filter</button>
    </form>
    {explanation}
    {!rows.length&&<p role="status">No users on this page.</p>}
    <ul className="grid min-w-0 gap-2 sm:grid-cols-2">
      {rows.map(user=><li key={user.id} className="min-w-0 rounded border border-zinc-800 bg-zinc-950">
        <Link prefetch={false} href={href({...keys,directoryUser:user.id})} className="block min-w-0 p-3 hover:bg-zinc-900 focus-visible:ring-2 focus-visible:ring-orange-400">
          <h3 className="break-all font-semibold underline">@{user.username}</h3>
          <p className="muted mb-2 text-sm">{role(user)} · {user.account_verified?'Account verified':'Account not verified'}{user.seller_role?(user.seller_verified?' · Seller verified':' · Seller not verified'):''}</p>
          <Earnings user={user} mode={mode}/>
        </Link>
      </li>)}
    </ul>
    <Pagination label="Users" params={keys} keyName="directoryPage" page={page} next={page*directoryPageSize<total} anchor="users"/>
  </section>;
}
