import Link from 'next/link';
import {requireAdministrator} from '@/lib/administrator';
import {admin} from '@/lib/server';
import RssPhotoReview from './RssPhotoReview';
import StockXPhotoReview,{StockXPhotoQueue} from './StockXPhotoReview';

type Release={
  id:string;brand:string;model_name:string;style_code_sku:string|null;colorway:string|null;
  release_date:string;release_at:string|null;source_url:string|null;retail_price_cents:number|null;
  status:'confirmed'|'rumored';featured:boolean;published:boolean;image_path:string|null;release_changed_at:string|null;
};

const columns='id,brand,model_name,style_code_sku,colorway,release_date,release_at,source_url,retail_price_cents,status,featured,published,image_path,release_changed_at';
const easternTime=new Intl.DateTimeFormat('en-GB',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const easternDate=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'});
const base='/admin/dropwatch';
const notices:Record<string,string>={
  saved:'Release saved.',
  invalid:'Check the release fields. Use a valid style code and an unambiguous New York launch time.',
  'invalid-source':'Confirmed drops need a verified official HTTPS source.',
  duplicate:'That brand and style code are already in DropWatch. Open the existing release to edit its details.',
  'photo-limit':'Choose an image no larger than 2 MB.',
  'photo-error':'The image could not be uploaded. Choose a JPG, PNG, or WebP up to 2 MB.',
  'photo-permission':'Confirm you have permission to publish that photo.',
  'save-error':'The release could not be saved. Try again.',
};

const socialNotices:Record<string,{text:string;ok:boolean}>={
  saved:{text:'Social webhook saved. New published or featured drops can now be sent to your workflow.',ok:true},
  disabled:{text:'Social webhook disabled.',ok:true},
  queued:{text:'Drop queued for your social workflow. Delivery does not confirm that the platforms published it.',ok:true},
  unconfigured:{text:'Save and enable a social webhook before sending a drop.',ok:false},
  invalid_url:{text:'Use a production HTTPS webhook URL from hosted n8n or Make.',ok:false},
  invalid_release:{text:'Only published releases can be sent to your social workflow.',ok:false},
  error:{text:'The social request could not be completed. Try again.',ok:false},
};

function SocialSettings({enabled,host,unavailable,open}:{enabled:boolean;host:string|null;unavailable:boolean;open:boolean}){
  return <details id="dropwatch-social" className="panel space-y-3" open={open}>
    <summary className="cursor-pointer font-semibold">Social auto-post</summary>
    <p className="muted text-sm">Connect a hosted n8n or Make workflow to send published and newly featured drops to your Instagram, Facebook Page, and X accounts. SoldKicks sends the release and caption to the workflow; it does not sign in or post directly.</p>
    <p className="text-sm">{unavailable?'Social webhook status is temporarily unavailable.':enabled&&host?'Enabled · '+host:'Not enabled'}</p>
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <Link href="/api/dropwatch/feed.xml">Public RSS feed</Link>
      <Link href="/api/dropwatch/feed.json">Public JSON feed</Link>
    </div>
    <form action="/api/admin/dropwatch/social" method="post" className="grid gap-3">
      <input type="hidden" name="action" value="save"/>
      <label>Social Auto-Post Webhook URL
        <input name="webhook_url" type="url" required maxLength={2048} autoComplete="off"
          placeholder={enabled?'Paste a new production webhook URL':'https://'} aria-describedby="dropwatch-social-hint"/>
      </label>
      <p id="dropwatch-social-hint" className="muted text-sm">Use the production, not test, URL from your workflow. The saved URL is kept private. Payloads include a product photo only when one has been uploaded with permission.</p>
      <div><button type="submit" className="primary" disabled={unavailable}>{enabled?'Replace webhook':'Save webhook'}</button></div>
    </form>
    {enabled&&<form action="/api/admin/dropwatch/social" method="post">
      <input type="hidden" name="action" value="disable"/>
      <button type="submit">Disable webhook</button>
    </form>}
  </details>;
}

function ReleaseForm({release}:{release:Release|null}) {
  return <form action="/api/admin/dropwatch" method="post" encType="multipart/form-data" className="panel grid gap-4">
    <h2>{release?'Edit release':'Add release'}</h2>
    {release&&<input type="hidden" name="id" value={release.id}/>}
    <div className="grid gap-3 sm:grid-cols-2">
      <label>Brand<input name="brand" required maxLength={64} defaultValue={release?.brand}/></label>
      <label>Model<input name="model_name" required maxLength={120} defaultValue={release?.model_name}/></label>
      <label>Colorway<input name="colorway" maxLength={120} defaultValue={release?.colorway??''}/></label>
      <label>Style code / SKU<input name="style_code_sku" required maxLength={64} defaultValue={release?.style_code_sku??''}/></label>
      <label>Release date (New York)<input name="release_date" type="date" required defaultValue={release?.release_date}/></label>
      <label>Exact launch time (New York, optional)<input name="release_time" type="time" defaultValue={release?.release_at?easternTime.format(new Date(release.release_at)):''}/></label>
      <label>US retail price ($)<input name="retail" type="number" min="0" max="99999.99" step="0.01"
        defaultValue={release?.retail_price_cents==null?'':(release.retail_price_cents/100).toFixed(2)}/></label>
      <label>Release status<select name="status" defaultValue={release?.status??'rumored'}>
        <option value="rumored">Rumored / Unconfirmed</option>
        <option value="confirmed">Confirmed</option>
      </select></label>
    </div>
    <label>Source URL<input name="source_url" type="url" maxLength={1000} placeholder="https://" defaultValue={release?.source_url??''}/></label>
    <label className="flex items-start gap-2"><input type="checkbox" className="w-auto shrink-0" name="verified_source"/>I verified the date against the official source above.</label>
    <div className="grid gap-2">
      <label>{release?.image_path?'Replace the current photo':'Upload a product photo'} (JPG, PNG or WebP, up to 2 MB)
        <input type="file" name="photo" accept="image/jpeg,image/png,image/webp"/></label>
      <label className="flex items-start gap-2"><input type="checkbox" className="w-auto shrink-0" name="permitted_photo"/>I have permission to publish this photo on SoldKicks.</label>
      {release?.image_path&&<label className="flex items-start gap-2"><input type="checkbox" className="w-auto shrink-0" name="remove_photo"/>Remove the current photo</label>}
    </div>
    <label className="flex items-start gap-2"><input type="checkbox" className="w-auto shrink-0" name="featured" defaultChecked={release?.featured}/>Feature on the homepage</label>
    <label className="flex items-start gap-2"><input type="checkbox" className="w-auto shrink-0" name="published" defaultChecked={release?.published}/>Publish on SoldKicks</label>
    {release?.release_changed_at&&<p className="muted">Launch date or time last changed: {easternDate.format(new Date(release.release_changed_at))} ET</p>}
    <div><button className="primary">{release?'Save changes':'Save release'}</button></div>
  </form>;
}

export default async function AdminDropwatch({searchParams}:{searchParams:Promise<{result?:string;edit?:string;page?:string;social_status?:string;rss_photo?:string;stockx_photo?:string}>}) {
  await requireAdministrator();
  const params=await searchParams;
  const page=Math.max(1,Math.min(1000,Number.parseInt(params.page??'1',10)||1));
  const pageSize=24;
  const validId=params.edit&&/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(params.edit)?params.edit:null;
  const client=admin();
  const [list,current,socialSettings]=await Promise.all([
    client.from('releases').select(columns).order('release_date',{ascending:false}).order('id').range((page-1)*pageSize,page*pageSize),
    validId?client.from('releases').select(columns).eq('id',validId).maybeSingle():null,
    client.from('dropwatch_social_settings').select('webhook_host,enabled').eq('id',true).maybeSingle(),
  ]);
  const socialState=socialSettings.data as {webhook_host:string|null;enabled:boolean}|null;
  const socialEnabled=Boolean(socialState?.enabled&&socialState.webhook_host);
  const socialNotice=params.social_status&&Object.hasOwn(socialNotices,params.social_status)?socialNotices[params.social_status]:null;
  const rows=(list.data??[]) as Release[];
  const release=current?.data as Release|null|undefined;
  const notice=params.result&&Object.hasOwn(notices,params.result)?notices[params.result]:null;
  return <main className="mx-auto max-w-5xl space-y-5">
    <div className="flex flex-wrap items-center gap-3"><Link href="/admin">← Admin</Link><Link href="/releases">View public calendar</Link><Link href="/admin/dropwatch#stockx-photo-review">Review StockX photos</Link><a href="#dropwatch-social">Social auto-post</a></div>
    <div><h1>DropWatch™ Management</h1><p className="muted">Manage upcoming sneaker drops. Unpublished releases stay private.</p></div>
    {notice&&<p role={params.result==='saved'?'status':'alert'}>{notice}</p>}
    {socialNotice&&<p role={socialNotice.ok?'status':'alert'}>{socialNotice.text}</p>}
    {(list.error||current?.error)&&<p role="alert">Some release details are temporarily unavailable.</p>}
    {validId&&!release&&!current?.error&&<p role="alert">That release could not be found.</p>}
    {release?<StockXPhotoReview id={release.id} status={params.stockx_photo}/>:<StockXPhotoQueue/>}
    <div className="grid gap-5 lg:grid-cols-[1.3fr_1fr]">
      <ReleaseForm key={release?.id??'new'} release={release??null}/>
      <section className="panel space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2>Releases</h2><Link href={base}>+ Add release</Link></div>
        {!list.error&&!rows.length&&<p>No releases on this page.</p>}
        <ul className="divide-y divide-zinc-700">{rows.slice(0,pageSize).map(row=><li key={row.id} className="py-2">
          <Link href={base+'?edit='+row.id+'&page='+page}>{row.brand} {row.model_name}</Link>
          <p className="muted text-sm">{row.style_code_sku||'No SKU'} · {row.release_date} · {row.published?'Published':'Draft'}{row.featured?' · Featured':''}</p>
          {row.published&&<form action="/api/admin/dropwatch/social" method="post" className="mt-2">
            <input type="hidden" name="action" value="send"/>
            <input type="hidden" name="release_id" value={row.id}/>
            <button type="submit" className="text-sm" disabled={!socialEnabled}
              title={socialEnabled?undefined:'Enable the social webhook first'}>Send to Socials</button>
          </form>}
        </li>)}</ul>
        <nav aria-label="Admin release pages" className="flex flex-wrap gap-4">{page>1&&<Link href={base+'?page='+(page-1)}>Previous</Link>}
          {rows.length>pageSize&&<Link href={base+'?page='+(page+1)}>Next</Link>}
        </nav>
        <p className="muted text-sm">Automated updates accept only the administrator-reviewed release file in the SoldKicks repository. Do not copy photos without permission.</p>
      </section>
    </div>
    {release&&<RssPhotoReview id={release.id} status={params.rss_photo}/>}
    <SocialSettings enabled={socialEnabled} host={socialState?.webhook_host??null} unavailable={Boolean(socialSettings.error)} open={Boolean(socialNotice)}/>
  </main>;
}
