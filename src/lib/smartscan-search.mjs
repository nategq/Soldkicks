// SmartScan catalog search ranking. Pure logic; identification only,
// never authenticity. Manual search covers brand, model, colorway and
// style code: a query like "Nike Dunk Panda" must rank by token coverage
// across all four fields instead of requiring one whole-phrase substring.
import {FOOTWEAR_CATEGORIES,combineAngleScores} from './smartscan-camera-first.mjs';

/**
 * Canonical style-code key: case- and separator-insensitive, so
 * DD1391-100, DD1391_100, "DD1391 100", dd1391.100 and DD1391100 all
 * collapse to DD1391100. Returns '' for anything without alphanumerics.
 * @param {unknown} value
 */
export function normalizeStyleCode(value){
  if(typeof value!=='string')return '';
  const collapsed=value.toUpperCase().replace(/[^A-Z0-9]/g,'');
  return collapsed.length<=64?collapsed:'';
}

/**
 * Bounded separator variants of a style code, exact stored form first.
 * Exact lookup fails closed when variants collide with distinct catalog
 * rows, so widening the alias list can never silently pick a wrong shoe.
 * @param {unknown} value
 * @returns {string[]}
 */
export function styleCodeAliases(value){
  if(typeof value!=='string')return [];
  const trimmed=value.trim();
  if(!trimmed||trimmed.length>64)return [];
  const groups=trimmed.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if(!groups.length)return [];
  const variants=[trimmed];
  if(groups.length>1){
    for(const separator of ['-','_',' ','.','/'])variants.push(groups.join(separator));
    variants.push(groups.join(''));
  }
  return [...new Set(variants)].slice(0,8);
}

const fold=value=>String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();

/**
 * Query tokens for candidate fetch and ranking. Single letters are noise,
 * single digits are model identity ("Jordan 1", "550", "6-Inch" -> 6).
 * Tokens are alphanumeric only, so they are safe inside PostgREST or().
 * @param {unknown} query
 * @returns {string[]}
 */
export function tokenizeSearchQuery(query){
  if(typeof query!=='string')return [];
  const tokens=fold(query).split(/[^a-z0-9]+/).filter(token=>
    token.length>=2||/^\d$/.test(token));
  return [...new Set(tokens)].slice(0,8);
}

const fieldText=value=>fold(value).replace(/[^a-z0-9]+/g,' ').trim();
const hasWord=(text,token)=>(' '+text+' ').includes(' '+token+' ');

/**
 * Score one catalog row against a search query. Exact normalized style
 * code dominates, then phrase hits in model/colorway, then per-token
 * coverage across brand/model/colorway/style. Confirmations are a tiny
 * tiebreak only (max +1), never enough to outrank a better textual match.
 * @param {{brand?:string|null,model?:string|null,colorway?:string|null,
 *          style_code?:string|null,styleCode?:string|null}} row
 * @param {string} query
 * @param {number} [confirmations]
 */
export function scoreCatalogMatch(row,query,confirmations=0){
  const tokens=tokenizeSearchQuery(query);
  if(!row||!tokens.length)return 0;
  const brand=fieldText(row.brand),model=fieldText(row.model),colorway=fieldText(row.colorway);
  const style=normalizeStyleCode(row.style_code??row.styleCode??'');
  const queryStyle=normalizeStyleCode(query);
  let score=0;
  if(style&&queryStyle.length>=4&&style===queryStyle)score+=1000;
  else if(style&&queryStyle.length>=5&&style.includes(queryStyle))score+=200;
  const phrase=tokens.join(' ');
  if(tokens.length>1){
    if(model.includes(phrase))score+=120;
    if(colorway.includes(phrase))score+=110;
    if((brand+' '+model).includes(phrase))score+=100;
    if((brand+' '+model+' '+colorway).includes(phrase))score+=90;
  }
  let covered=0;
  for(const token of tokens){
    let hit=false;
    if(hasWord(model,token)){score+=40;hit=true;}
    else if(model.includes(token)){score+=24;hit=true;}
    if(hasWord(colorway,token)){score+=38;hit=true;}
    else if(colorway.includes(token)){score+=22;hit=true;}
    if(hasWord(brand,token)){score+=20;hit=true;}
    else if(brand.includes(token)){score+=10;hit=true;}
    if(style&&token.length>=3&&style.includes(token.toUpperCase())){score+=26;hit=true;}
    if(hit)covered++;
  }
  if(!covered&&score<200)return 0;
  score+=Math.round(60*(covered/tokens.length));
  if(covered===tokens.length)score+=40;
  const confirmed=Number.isFinite(confirmations)?Math.max(0,confirmations):0;
  return score+Math.min(confirmed,100)/100;
}

/**
 * Rank candidate rows for a query, best first; non-matches drop out.
 * Deterministic tiebreaks (model, then id) keep results stable.
 * @template {{id?:string,brand?:string|null,model?:string|null,
 *   colorway?:string|null,style_code?:string|null,styleCode?:string|null}} T
 * @param {readonly T[]} rows
 * @param {string} query
 * @param {Map<string,number>} [confirmationsById]
 * @returns {T[]}
 */
export function rankCatalogMatches(rows,query,confirmationsById){
  return (rows??[])
    .map(row=>({row,score:scoreCatalogMatch(row,query,confirmationsById?.get(row.id)??0)}))
    .filter(item=>item.score>0)
    .sort((a,b)=>b.score-a.score
      ||String(a.row.model??'').localeCompare(String(b.row.model??''))
      ||String(a.row.id??'').localeCompare(String(b.row.id??'')))
    .map(item=>item.row);
}

const isoDate=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const parsed=new Date(value+'T00:00:00Z');
  return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value?value:null;
};

/**
 * Validate optional catalog search filters. Category must come from the
 * footwear taxonomy (never guessed); release bounds are real calendar
 * dates; releaseYear expands to that year's inclusive range. Invalid
 * filters are errors, never silently ignored.
 * @param {{category?:unknown,releaseFrom?:unknown,releaseTo?:unknown,
 *          releaseYear?:unknown}} [input]
 * @returns {{filters:{category:string|null,releaseFrom:string|null,
 *   releaseTo:string|null},errors:string[]}}
 */
export function validateSearchFilters(input={}){
  const errors=[];
  let category=null,releaseFrom=null,releaseTo=null;
  if(input?.category!==undefined&&input.category!==null&&input.category!==''){
    const value=typeof input.category==='string'?input.category.trim().toLowerCase():'';
    if(FOOTWEAR_CATEGORIES.includes(value))category=value;
    else errors.push('Category must be one of: '+FOOTWEAR_CATEGORIES.join(', ')+'.');
  }
  if(input?.releaseYear!==undefined&&input.releaseYear!==null){
    const year=input.releaseYear;
    if(Number.isInteger(year)&&year>=1900&&year<=2100){
      releaseFrom=year+'-01-01';releaseTo=year+'-12-31';
    }else errors.push('Release year must be a four-digit year.');
  }
  for(const [field,assign] of [['releaseFrom',v=>releaseFrom=v],['releaseTo',v=>releaseTo=v]]){
    const raw=input?.[field];
    if(raw===undefined||raw===null||raw==='')continue;
    const value=isoDate(raw);
    if(value)assign(value);
    else errors.push(field==='releaseFrom'?'Release-from must be a valid YYYY-MM-DD date.'
      :'Release-to must be a valid YYYY-MM-DD date.');
  }
  if(releaseFrom&&releaseTo&&releaseFrom>releaseTo)
    errors.push('Release-from must not be after release-to.');
  return {filters:{category,releaseFrom,releaseTo},errors};
}

/**
 * Whether a catalog row passes validated search filters. Rows without a
 * recorded category/release date never pass a filter on that field:
 * unknown is unverified, not a match.
 * @param {{footwear_category?:string|null,category?:string|null,
 *          release_date?:string|null,releaseDate?:string|null}} row
 * @param {{category?:string|null,releaseFrom?:string|null,releaseTo?:string|null}} filters
 */
export function catalogRowPassesFilters(row,filters){
  if(!filters)return true;
  if(filters.category&&(row?.footwear_category??row?.category??null)!==filters.category)return false;
  const released=row?.release_date??row?.releaseDate??null;
  if(filters.releaseFrom&&(!released||released<filters.releaseFrom))return false;
  if(filters.releaseTo&&(!released||released>filters.releaseTo))return false;
  return true;
}

/**
 * Combine visual candidate rows from up to three capture angles: the best
 * similarity per catalog identity wins, sorted best first, before the
 * unchanged visual-match thresholds are applied.
 * @template {{catalog_id:string,similarity:number}} T
 * @param {ReadonlyArray<readonly T[]>} angleRows
 * @returns {T[]}
 */
export function combineVisualMatches(angleRows){
  const mapped=(angleRows??[]).map(rows=>(rows??[])
    .filter(row=>row?.catalog_id&&Number.isFinite(row.similarity))
    .map(row=>({id:row.catalog_id,score:row.similarity,row})));
  return combineAngleScores(mapped).map(item=>item.row);
}
