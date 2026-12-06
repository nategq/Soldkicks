export type DashboardKind='buyer'|'seller';
export type DashboardStudioModule={id:string;label:string;href:string;description:string};

export const dashboardThemes=[
  {id:'midnight',label:'SoldKicks Midnight',texture:''},
  {id:'carbon',label:'Carbon Mesh',texture:'repeating-linear-gradient(45deg,#111722 0 3px,#1d2530 3px 6px,#111722 6px 9px)'},
  {id:'hardwood',label:'Hardwood Court',texture:'repeating-linear-gradient(90deg,#1c1718 0 24px,#2c2321 24px 48px,#221a1b 48px 72px)'},
  {id:'concrete',label:'Vault Concrete',texture:'repeating-linear-gradient(155deg,#292d35 0 2px,#232731 2px 16px,#2f343d 16px 18px)'},
  {id:'obsidian',label:'Obsidian Gold',texture:'repeating-linear-gradient(132deg,#171722 0 36px,#4b3a1e 36px 37px,#20202b 37px 63px)'},
] as const;
export type DashboardTheme=typeof dashboardThemes[number]['id'];

const buyerModules=[
  {id:'scan',label:'SmartScan™',href:'/scan',description:'Identify footwear without posting a listing.'},
  {id:'purchases',label:'Purchases & Active Bids',href:'/profile?view=purchases',description:'See your orders and bid activity.'},
  {id:'library',label:'Footwear Library™',href:'/footwear-library',description:'Research footwear by name, brand or style code.'},
  {id:'messages',label:'Messages',href:'/profile/mail',description:'Read your SoldKicks inbox and order conversations.'},
  {id:'chat',label:'Community Live Chat',href:'/community',description:'Talk footwear and share marketplace finds.'},
  {id:'marketplace',label:'Marketplace',href:'/marketplace',description:'Browse shops and available pairs.'},
  {id:'saved',label:'Saved Footwear',href:'/profile?view=saved',description:'Return to the pairs you saved.'},
  {id:'live',label:'Live Rooms',href:'/live-rooms',description:'Find a broadcast or auction to watch.'},
  {id:'alerts',label:'My DropWatch™ Alerts',href:'/releases/alerts',description:'Manage release follows and reminders.'},
] satisfies DashboardStudioModule[];
const sellerModules=[
  {id:'quick-list',label:'Quick List via SmartScan™',href:'/sell/post',description:'Identify a pair and review the listing before publishing.'},
  {id:'storefront',label:'Edit My Storefront',href:'',description:'Manage your shop identity and layout.'},
  {id:'listings',label:'Active Listings & Auctions',href:'/sell?view=listings',description:'Manage listed footwear and auctions.'},
  {id:'ship',label:'Orders to Ship',href:'/sell#orders-shipping',description:'See paid orders and enter tracking.'},
  {id:'earnings',label:'Earnings & Stripe Connect Status',href:'/sell',description:'See orders and existing payout access.'},
  {id:'shipping-presets',label:'Saved Shipping Presets',href:'/sell/post#shipping-presets',description:'Reuse your preferred shipping estimate.'},
  {id:'host',label:'Timed Auctions & Live Studio',href:'/sell/studio',description:'Open existing hosting tools; payment availability is shown in Studio.'},
  {id:'seller-tools',label:'Seller Tools & Listing Check',href:'/seller-tools#listing-check',description:'Check a listing before publishing it.'},
  ...buyerModules,
] satisfies DashboardStudioModule[];

export function dashboardModuleIds(kind:DashboardKind){
  return (kind==='buyer'?buyerModules:sellerModules).map(module=>module.id);
}

export function dashboardModules(kind:DashboardKind,userId:string,canTrade:boolean,available:{library?:boolean;chat?:boolean}={}):DashboardStudioModule[]{
  const modules=kind==='buyer'?buyerModules:sellerModules;
  return modules.filter(m=>(m.id!=='chat'||available.chat!==false)&&(m.id!=='library'||available.library!==false))
    .filter(m=>canTrade||!['quick-list','storefront','shipping-presets','host','seller-tools'].includes(m.id))
    .map(m=>m.id==='storefront'?{...m,href:'/sellers/'+encodeURIComponent(userId)+'?view=settings'}:m);
}

export type DashboardPreferences={theme:DashboardTheme;order:string[];pinned:string[];hidden:string[]};
export const dashboardDefaults:DashboardPreferences={theme:'midnight',order:[],pinned:[],hidden:[]};

function validIds(values:unknown,allowed:string[]){
  return Array.isArray(values)?[...new Set(values.filter((v):v is string=>typeof v==='string'&&allowed.includes(v)))]:[];
}

export function normalizeDashboardPreferences(input:Record<string,unknown>,kind:DashboardKind):DashboardPreferences{
  const ids=dashboardModuleIds(kind);
  const order=validIds(input.order,ids);
  const hidden=validIds(input.hidden,ids);
  return {
    theme:dashboardThemes.find(t=>t.id===input.theme)?.id??'midnight',
    order:[...order,...ids.filter(id=>!order.includes(id))],
    pinned:validIds(input.pinned,ids).filter(id=>!hidden.includes(id)),
    hidden,
  };
}

export function visibleDashboardModules(modules:DashboardStudioModule[],preferences:DashboardPreferences){
  const byId=new Map(modules.map(module=>[module.id,module]));
  const order=[...preferences.order,...byId.keys()].filter((id,index,list)=>list.indexOf(id)===index);
  const available=order.filter(id=>byId.has(id)&&!preferences.hidden.includes(id));
  return [...available.filter(id=>preferences.pinned.includes(id)),...available.filter(id=>!preferences.pinned.includes(id))]
    .map(id=>byId.get(id)!);
}

export function moveDashboardModule(order:string[],id:string,direction:-1|1){
  const next=[...order];
  const from=next.indexOf(id);
  const to=from+direction;
  if(from<0||to<0||to>=next.length)return next;
  [next[from],next[to]]=[next[to],next[from]];
  return next;
}
