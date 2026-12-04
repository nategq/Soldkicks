/** Keep a visible item selected across reordering, or fall to the nearest remaining slot. */
export function resolveSwipeItem(items:readonly {id:string}[],id:string|null,fallbackIndex:number){
  if(!items.length)return null;
  const match=id===null?-1:items.findIndex(item=>item.id===id);
  const index=match>=0?match:Math.min(Math.max(fallbackIndex,0),items.length-1);
  return {id:items[index].id,index};
}

/** Scroll snapping can stop between slides, so use the nearest visible top. */
export function nearestSwipeItem(items:readonly {id:string;distance:number}[]){
  let best:string|null=null;
  let distance=Infinity;
  for(const item of items){
    if(item.distance<distance){
      distance=item.distance;
      best=item.id;
    }
  }
  return best;
}
