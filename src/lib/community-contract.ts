import {z} from 'zod';

export const communityId=z.union([z.string().regex(/^[1-9][0-9]{0,15}$/),z.number().int().positive()])
  .transform(Number).refine(Number.isSafeInteger);
export const optionalCommunityCursor=communityId.optional();
export const communityReactions=['👍','❤️','🔥','👟','😂','🙌'] as const;
const reason=z.string().trim().min(3).max(300);
export const communityAction=z.discriminatedUnion('action',[
  z.object({action:z.literal('send'),body:z.string().trim().max(500),replyTo:communityId.optional(),listingId:z.uuid().optional()}).strict(),
  z.object({action:z.literal('react'),messageId:communityId,emoji:z.enum(communityReactions),active:z.boolean()}).strict(),
  z.object({action:z.literal('report'),messageId:communityId,reason}).strict(),
  z.object({action:z.literal('block'),userId:z.uuid(),active:z.boolean()}).strict(),
]);
export const communityModeration=z.discriminatedUnion('action',[
  z.object({action:z.literal('remove'),messageId:communityId}).strict(),
  z.object({action:z.literal('resolve'),reportId:communityId}).strict(),
  z.object({action:z.enum(['mute','suspend','ban','lift']),userId:z.uuid(),durationMinutes:z.number().int().min(1).max(43200).optional(),reason:reason.optional()}).strict(),
]);

// Messages render as plain text; links and contact information must not bypass
// typed listing shares or stay visible in the public community feed.
export function communityTextAllowed(value:string){
  const s=value.normalize('NFKC');
  return !/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u.test(s)
    && !/(?:https?:|www\.|(?:[\p{L}\p{N}-]+\.)+(?:com|net|org|info|io|app|dev|co|me|gg|xyz|ru|cn)\b)/iu.test(s)
    && !/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/iu.test(s)
    && !/(?:^|[^\d])(?:\+?\d[ ().-]*){7,}(?:$|[^\d])/u.test(s);
}
