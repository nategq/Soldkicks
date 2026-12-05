type Identity={id:string;styleCode:string|null;brand:string|null;model:string|null;source:string};

function matchKey(match:Identity|undefined){
  if(!match)return '';
  if(match.styleCode)return 'sku:'+match.styleCode.trim().toUpperCase();
  if(match.source==='catalog')return 'catalog:'+match.id;
  return match.model?'name:'+([match.brand,match.model].filter(Boolean).join(' ').toLowerCase().trim()):'';
}

export function recentScanMatches(){
  let held=new Set<string>();
  const recentlyHandled=new Map<string,number>();
  function prune(now:number){
    for(const [key,expiry] of recentlyHandled)if(expiry<=now)recentlyHandled.delete(key);
  }
  return {
    remember(match:Identity|undefined,now=Date.now()){
      prune(now);
      const key=matchKey(match);
      if(key)recentlyHandled.set(key,now+12_000);
    },
    hold(...matches:(Identity|undefined)[]){
      held=new Set(matches.map(matchKey).filter(Boolean));
    },
    has(match:Identity,now=Date.now()){
      prune(now);
      const key=matchKey(match);
      return held.has(key)||recentlyHandled.has(key);
    },
  };
}
