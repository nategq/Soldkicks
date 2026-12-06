export const buyerReviewTags=[
  ['as-described','As Described'],['fast-shipping','Fast Shipping'],
  ['great-packaging','Great Packaging'],['smooth-chat','Smooth Chat'],
] as const;

type ReviewTag=typeof buyerReviewTags[number][0];
type ReviewForm={rating:number;comment:string;tags:ReviewTag[]};
const tagKeys=new Set<string>(buyerReviewTags.map(([key])=>key));
const privateContact=/@[A-Z\d]+\.[A-Z]{2,}|https?:\/\/|www\.|\d[\d ().+\-]{7,}\d/i;

export function parseBuyerReviewForm(form:FormData):ReviewForm|null {
  const rating=form.get('rating');
  const comment=form.get('body');
  const tags=form.getAll('tags');
  if(typeof rating!=='string'||!(/^[1-5]$/).test(rating)||typeof comment!=='string'||
    comment.trim().length>1200||privateContact.test(comment)||tags.length>4||new Set(tags).size!==tags.length||
    tags.some(tag=>typeof tag!=='string'||!tagKeys.has(tag)))return null;
  return {rating:Number(rating),comment:comment.trim(),tags:tags as ReviewTag[]};
}

export type VerifiedReviewPage={
  average:number|null;count:number;verifiedStore:boolean;
  reviews:{rating:number;comment:string|null;tags:ReviewTag[];date:string}[];
};
