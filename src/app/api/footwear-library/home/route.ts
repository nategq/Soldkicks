import {footwearLibraryEnabled} from '@/lib/footwear-library-rollout';
import {parseFootwearLibraryFilters} from '@/lib/footwear-library-filters';
import {readFootwearLibraryBrands,searchFootwearLibrary} from '@/lib/footwear-library';

export const dynamic='force-dynamic';
const headers={'Cache-Control':'no-store'};

export async function GET(request:Request){
  if(!footwearLibraryEnabled())return Response.json({error:'Not found'},{status:404,headers});
  const p=new URL(request.url).searchParams;
  try{
    if(p.get('mode')==='brands'){
      const rows=await readFootwearLibraryBrands();
      return Response.json({brands:rows.map(row=>row.brand)},{headers});
    }
    const filters=parseFootwearLibraryFilters({q:p.get('q')??'',brand:p.get('brand')??'',stock:p.get('stock')??''});
    if(!filters.query&&!filters.brand&&!filters.stock)return Response.json({styles:[]},{headers});
    const {styles}=await searchFootwearLibrary(filters,4);
    return Response.json({styles:styles.map(({id,brand,model,colorway,style_code,available_quantity})=>
      ({id,brand,model,colorway,style_code,available_quantity}))},{headers});
  }catch{
    return Response.json({error:'Footwear search is temporarily unavailable'},{status:503,headers});
  }
}
