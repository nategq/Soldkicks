import {z} from 'zod';
import {boxes,colors,conditions,sizeSystems} from './market';

import {footwearSizingValues} from './footwear-sizing';
import {listingFootwearCategories} from './listing-footwear-category';

export const footwearSizing=z.enum(footwearSizingValues);

export const listingDetails=z.object({
  brand:z.string().trim().min(1).max(64).refine(value=>!Array.from(value).some(character=>character.charCodeAt(0)<32||(character.charCodeAt(0)>=127&&character.charCodeAt(0)<=159))),
  size_system:z.enum(sizeSystems),
  footwear_sizing:footwearSizing.nullable().optional(),
  footwear_category:z.enum(listingFootwearCategories).nullable().optional(),
  us_size:z.number(),
  main_color:z.enum(colors).nullable(),
  condition:z.enum(conditions),
  box_status:z.enum(boxes),
  listing_type:z.enum(['buy_now','timed_auction','live_auction']),
  price_cents:z.number().int().min(500).max(1000000),
  description:z.string().trim().max(2000).transform(value=>value||null).optional(),
});
