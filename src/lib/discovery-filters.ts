export const homepageBrands=['Jordan','Nike','Adidas','New Balance','ASICS'] as const;
export type HomeBrand=typeof homepageBrands[number];
export function homepageBrand(value:unknown){
  return homepageBrands.find(brand=>brand===value);
}

// Filter the amount displayed on a card: active bid, or base price if no bid exists.
export const under150PriceFilter='high_bid_cents.lt.15000,and(high_bid_cents.is.null,price_cents.lt.15000)';
