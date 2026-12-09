'use client';

import {useState} from 'react';
import {fetchScanCatalog} from '../live-lookup';

const fixtures=[
  {code:'DZ5485-612',expected:true},
  {code:'IH5564',expected:true},
  {code:'TB010061713',expected:true},
  {code:'SOLDKICKS-FAKE-FIXTURE',expected:false},
];
type Sample={ms:number;pass:boolean};
function percentile(ordered:number[],p:number){return ordered[Math.ceil(ordered.length*p)-1]}

export default function ExactBenchmark(){
  const [running,setRunning]=useState(false);
  const [summary,setSummary]=useState<string>();
  async function run(){
    setRunning(true);
    setSummary(undefined);
    const samples:Sample[]=[];
    try{
      for(let i=0;i<10;i++){
        const fixture=fixtures[i%fixtures.length];
        const start=performance.now();
        const result=await fetchScanCatalog({code:fixture.code},AbortSignal.timeout(6000));
        const pass=fixture.expected
          ?result.confidence==='exact'&&result.matches.length===1&&result.matches[0].styleCode===fixture.code
          :result.matches.length===0;
        samples.push({ms:Math.round(performance.now()-start),pass});
      }
      const warm=samples.slice(1).map(sample=>sample.ms).sort((a,b)=>a-b);
      setSummary(`${samples.filter(s=>s.pass).length}/${samples.length} expected outcomes. First request ${samples[0].ms} ms. Remaining 9: p50 ${percentile(warm,.5)} ms, p95 ${percentile(warm,.95)} ms.`);
    }catch{
      setSummary(`Stopped after ${samples.length}/10 requests. Wait a minute and try once, or share this result.`);
    }finally{setRunning(false)}
  }
  return <section className="space-y-3">
    <button type="button" className="primary min-h-11" disabled={running} onClick={()=>void run()}>
      {running?'Measuring…':'Run 10 exact lookups'}
    </button>
    {summary&&<p role="status">{summary}</p>}
  </section>;
}
