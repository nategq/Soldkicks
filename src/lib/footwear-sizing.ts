export const footwearSizingValues=['mens','womens'] as const;
export type FootwearSizing=(typeof footwearSizingValues)[number];
export const footwearSizingLabels:Record<FootwearSizing,string>={mens:'Men’s',womens:'Women’s'};

const guides={
  nike:{name:'Nike / Jordan',difference:1.5,url:'https://www.nike.com/size-fit/womens-footwear'},
  adidas:{name:'adidas',difference:1,url:'https://www.adidas.com/us/help/size_charts/women-shoes'},
  newBalance:{name:'New Balance',difference:1.5,url:'https://www.newbalance.com/size-guide.html'},
} as const;

export const footwearGuides=Object.values(guides);

export function shoeSizeGuide(brand?:string|null){
  switch(brand?.trim().toLowerCase()){
    case 'nike':case 'jordan':case 'air jordan':return guides.nike;
    case 'adidas':return guides.adidas;
    case 'new balance':return guides.newBalance;
    default:return null;
  }
}

