export const rehearsalRoomId='56798136-5d26-4b42-88ef-705f88ac9bef';
export const rehearsalLotId='c31ede63-58d4-485e-82a6-6907608d655c';
export function isPrivateRehearsalRoom(id){
  return typeof id==='string'&&id.toLowerCase()===rehearsalRoomId;
}
export function rehearsalHostBody(action,openingBidDollars){
  if(action==='open_broadcast')return {action,roomId:rehearsalRoomId};
  if(action==='prepare'&&typeof openingBidDollars==='string'&&/^\d{1,5}(\.\d{1,2})?$/.test(openingBidDollars)){
    const [whole,fraction='']=openingBidDollars.split('.');
    const openingBidCents=Number(whole)*100+Number(fraction.padEnd(2,'0'));
    if(openingBidCents>=500&&openingBidCents<=1000000)
      return {action,roomId:rehearsalRoomId,listingId:rehearsalLotId,openingBidCents};
  }
  return null;
}
