type Mismatch={original_catalog_id:string;selected_catalog_id:string;reports:number};
export type LearningStats={positive:number;negative:number;corrections:number;reviewed:number;mismatches:Mismatch[]};
function count(value:unknown){
 return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:0;
}
function record(value:unknown):Record<string,unknown>{
 return typeof value==='object'&&value!==null&&!Array.isArray(value)?value as Record<string,unknown>:{};
}
export function parseLearningStats(value:unknown):LearningStats|null{
 const item=record(value);
 if(!['positive','negative','corrections','reviewed'].some(key=>typeof item[key]==='number'))return null;
 const mismatches=(Array.isArray(item.mismatches)?item.mismatches:[]).slice(0,20).flatMap(raw=>{
  const row=record(raw);
  return typeof row.original_catalog_id==='string'&&typeof row.selected_catalog_id==='string'&&count(row.reports)>0
    ?[{original_catalog_id:row.original_catalog_id,selected_catalog_id:row.selected_catalog_id,reports:count(row.reports)}]:[];
 });
 return {positive:count(item.positive),negative:count(item.negative),corrections:count(item.corrections),reviewed:count(item.reviewed),mismatches};
}
export function coverageRatio(positive:number,negative:number){
 return positive+negative===0?null:Math.round(positive/(positive+negative)*100);
}
export function catalogVector(raw:unknown){
 if(typeof raw==='string'){
   if(raw.length>16000)return null;
   try{raw=JSON.parse(raw);}catch{return null;}
 }
 return Array.isArray(raw)&&raw.length===512&&raw.every(v=>typeof v==='number'&&Number.isFinite(v))?raw as number[]:null;
}
