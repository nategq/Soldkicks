// Only informational routes may open over a page. Never intercept a workflow.
export const policyPanels={
  '/terms':'Terms of Service',
  '/privacy':'Privacy Policy',
  '/community-guidelines':'Community Guidelines',
  '/authenticity':'Authenticity Policy',
  '/buyer-protection':'Buyer Protection & Refunds',
  '/seller-agreement':'Seller Agreement',
  '/auction-rules':'Auction Rules',
} as const;

export const infoPanels={
  '/faq':'How It Works / FAQ',
  '/get-app':'Get App',
  '/about':'About SoldKicks',
  '/seller-guide':'Seller Guide',
  '/contact':'Contact SoldKicks',
  '/policies':'Policies',
  ...policyPanels,
} as const;

export type InfoPath=keyof typeof infoPanels;
export function isInfoPath(path:string):path is InfoPath{
  return Object.hasOwn(infoPanels,path);
}
