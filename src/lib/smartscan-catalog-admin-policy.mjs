// Admin catalog mutation policy (Phase 11 G3).
// Pure decision logic for src/app/admin/catalog/page.tsx mutate(): locked
// (verified_by_admin) rows require an explicit unlock + reason for any
// mutation, identity changes clear the lock and force pending review, and
// deleting an approved or locked row requires typing its style code.
// The sandbox-only replacement-reference guards now apply everywhere.

/**
 * @param {{
 *  action:'save'|'approve'|'reject'|'delete',
 *  previous:{verified_by_admin?:boolean|null,review_status?:string|null,style_code:string,
 *    reference_photo_path?:string|null,embedding_model?:string|null},
 *  identityChanged?:boolean,
 *  unlockVerified?:boolean,
 *  unlockReason?:string|null,
 *  typedStyleCode?:string|null,
 *  hasReplacementPhoto?:boolean,
 *  hasReplacementVector?:boolean,
 *  sandbox?:boolean,
 * }} input
 * @returns {{ok:true,clearVerified:boolean,forcePending:boolean,locked:boolean}|
 *           {ok:false,error:string,locked:boolean}}
 */
export function evaluateCatalogMutation(input){
  const {action,previous}=input;
  const locked=previous.verified_by_admin===true;
  const fail=error=>({ok:false,error,locked});
  if(action==='delete'&&input.sandbox)
    return fail('Permanent deletion is disabled for this Sandbox workflow. Use Reject to retain the record.');
  if(locked){
    if(!input.unlockVerified)
      return fail('This catalog entry is locked (admin-verified). Check the unlock box and give a reason to change it.');
    if((input.unlockReason??'').trim().length<12)
      return fail('Give a reason of at least 12 characters for unlocking this admin-verified entry.');
  }
  if(action==='delete'){
    if(locked||previous.review_status==='approved'){
      const typed=(input.typedStyleCode??'').trim().toUpperCase();
      if(!typed||typed!==previous.style_code.trim().toUpperCase())
        return fail('Type the exact style code to permanently delete an approved or locked catalog entry.');
    }
    return {ok:true,clearVerified:false,forcePending:false,locked};
  }
  const identityChanged=input.identityChanged===true;
  const hasExistingVisual=Boolean(previous.reference_photo_path||previous.embedding_model);
  if(identityChanged&&hasExistingVisual&&!input.hasReplacementPhoto)
    return fail('Attach a verified replacement reference to change the identity; the existing photo and embedding are preserved.');
  if(input.hasReplacementPhoto&&previous.embedding_model&&!input.hasReplacementVector)
    return fail('Supply a valid new embedding to replace the existing reference; the earlier embedding is preserved.');
  return {
    ok:true,
    locked,
    // A changed identity is no longer the identity an admin verified:
    // drop the lock and require a fresh approval, even on "approve".
    clearVerified:identityChanged&&locked,
    forcePending:identityChanged,
  };
}
