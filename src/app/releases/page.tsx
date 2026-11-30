import {configured,db} from '@/lib/server';

export default async function Releases(){
  const {data,error}=configured()?await (await db()).from('releases').select('*').gte('release_date',new Date().toISOString().slice(0,10)).order('release_date'):{data:null,error:null};
  return <section className="space-y-5"><h1>Upcoming Releases</h1>
    <p className="muted">Sneaker drop dates and official release links.</p>
    {error&&<p role="alert">The release calendar is temporarily unavailable.</p>}
    {!error&&!data?.length&&<p className="panel">No upcoming drops are scheduled.</p>}
    <ol className="grid gap-3 md:grid-cols-2">{data?.map(drop=><li key={drop.id} className="panel">
      <time className="font-semibold text-emerald-400" dateTime={drop.release_date}>{new Intl.DateTimeFormat('en-US',{dateStyle:'long',timeZone:'UTC'}).format(new Date(drop.release_date))}</time>
      <h2>{drop.brand} {drop.model_name}</h2><p className="muted">{drop.style_code_sku}</p>
      {drop.source_url&&<a className="button mt-3" href={drop.source_url}>Release details</a>}
    </li>)}</ol>
  </section>;
}
