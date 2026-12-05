type AnglePresence = {data: readonly unknown[] | null; error: unknown};

// Keep unchanged metadata editable. Before publishing replacement identity
// data, hold any approved supplemental references for a separate review.
export async function assertIdentityEditPreservesAngles(
  sandbox: boolean,
  identityChanged: boolean,
  findApprovedAngles: () => PromiseLike<AnglePresence>,
){
  if(!sandbox||!identityChanged)return;
  const {data,error}=await findApprovedAngles();
  if(error||!data)throw new Error('Could not verify supplemental references. The existing identity and references were left unchanged.');
  if(data.length)throw new Error('This identity has approved supplemental angles. Review their association before changing the brand, model, colorway, or style code.');
}
