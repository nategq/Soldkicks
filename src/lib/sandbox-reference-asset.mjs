const sandboxOrigin='https://uorfkmptxsgwdkezacyc.supabase.co';
const approved=new Set(['ref-DD1391-101.jpg','ref-DN3707-100.jpg','ref-DX2454-106.jpg','ref-DC1788-029.jpg']);

// These reviewed static fixtures have pinned license provenance. No user-supplied
// path can make the scanner fetch another origin or an arbitrary app route.
export function sandboxReferenceAsset(filename,origin){
  return origin===sandboxOrigin&&approved.has(filename)?'/catalog/references/'+filename:undefined;
}
