export const userPreviewViews=[
  {value:'buyer',label:'Buyer Dashboard'},
  {value:'seller',label:'Seller Tools'},
  {value:'storefront',label:'Public Storefront'},
] as const;
export type UserPreviewView=(typeof userPreviewViews)[number]['value'];

export function userPreviewId(value:unknown):string|null{
  return typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)?value.toLowerCase():null;
}

export function userPreviewView(value:unknown):UserPreviewView{
  return value==='seller'||value==='storefront'?value:'buyer';
}

export function userPreviewListingPage(value:unknown){
  return typeof value==='string'&&/^[1-9][0-9]{0,3}$/.test(value)?Number(value):1;
}

export function userPreviewDirectoryContext(role:unknown,page:unknown){
  return {
    role:role==='sellers'||role==='buyers'?role:'all',
    page:typeof page==='string'&&/^[1-9][0-9]{0,5}$/.test(page)?page:'1',
  };
}

type DirectoryContext=ReturnType<typeof userPreviewDirectoryContext>;
export function userPreviewHref(id:string,view:UserPreviewView,context?:DirectoryContext,listingPage=1){
  const validId=userPreviewId(id);
  if(!validId)throw new Error('Invalid preview target');
  const query=new URLSearchParams({view});
  if(context){
    const {role,page}=userPreviewDirectoryContext(context.role,context.page);
    query.set('directoryRole',role);
    query.set('directoryPage',page);
  }
  if(view==='storefront'&&listingPage>1)query.set('listingPage',String(userPreviewListingPage(String(listingPage))));
  return '/admin/view-as/'+validId+'?'+query.toString();
}

export function exitUserPreviewHref(id:string,context:DirectoryContext){
  const validId=userPreviewId(id);
  if(!validId)throw new Error('Invalid preview target');
  const {role,page}=userPreviewDirectoryContext(context.role,context.page);
  return '/admin?'+new URLSearchParams({tab:'users',directoryUser:validId,directoryRole:role,directoryPage:page}).toString()+'#users';
}

export function publicUserPreviewImage(value:unknown,storageOrigin:unknown){
  if(typeof value!=='string'||/[\u0000-\u0020\\]/.test(value))return null;
  // Same-site static artwork or the project's explicitly public photo bucket.
  if(/^\/[A-Za-z0-9_.-]+\.(?:webp|png|jpe?g|avif)$/i.test(value))return value;
  if(typeof storageOrigin!=='string')return null;
  try{
    // Reject path traversal before URL normalization can conceal it.
    if(/(?:^|\/)\.{1,2}(?:\/|$)|%2e|%2f|%5c|%25/i.test(value))return null;
    const image=new URL(value),trusted=new URL(storageOrigin);
    if(image.protocol!=='https:'||image.origin!==trusted.origin||image.username||image.password||
      image.search||image.hash||!image.pathname.startsWith('/storage/v1/object/public/sneaker-photos/'))return null;
    return image.href;
  }catch{return null;}
}
