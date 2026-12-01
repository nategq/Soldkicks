import {createServerClient} from '@supabase/ssr';
import {NextRequest,NextResponse} from 'next/server';

export async function proxy(request: NextRequest) {
  let response=NextResponse.next({request});
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const pathname=request.nextUrl.pathname;
  const matches=(prefix:string)=>pathname===prefix || pathname.startsWith(prefix+'/');
  const privateRoute=['/admin','/profile','/sell','/orders','/refund-review','/account','/checkout'].some(matches);
  const noindex=privateRoute || matches('/login') || matches('/auth');
  const finish=(result:NextResponse)=>{
    if(noindex) result.headers.set('X-Robots-Tag','noindex, nofollow');
    if(privateRoute) result.headers.set('Cache-Control','private, no-store');
    return result;
  };
  const deny=()=>{
    const redirect=NextResponse.redirect(new URL('/login',request.url));
    response.cookies.getAll().forEach(cookie=>redirect.cookies.set(cookie));
    return finish(redirect);
  };
  if (!url || !key) return privateRoute?deny():finish(response);
  const client=createServerClient(url,key,{cookies:{
    getAll:()=>request.cookies.getAll(),
    setAll(values){
      values.forEach(({name,value})=>request.cookies.set(name,value));
      response=NextResponse.next({request});
      values.forEach(({name,value,options})=>response.cookies.set(name,value,options));
    },
  }});
  const {data:{user},error}=await client.auth.getUser();
  if(privateRoute && pathname!=='/admin' && (error || !user)) return deny();
  if(user?.user_metadata?.username_required===true && !matches('/profile') && !matches('/auth') && !matches('/login')){
    const next=NextResponse.redirect(new URL('/profile',request.url));
    response.cookies.getAll().forEach(cookie=>next.cookies.set(cookie));
    return finish(next);
  }
  if(matches('/admin') && pathname!=='/admin'){
    const allowed=process.env.ADMIN_EMAIL?.trim().toLowerCase();
    if(!allowed || !user?.email_confirmed_at || user.email?.toLowerCase()!==allowed){
      const forbidden=new NextResponse('Forbidden',{status:403});
      response.cookies.getAll().forEach(cookie=>forbidden.cookies.set(cookie));
      return finish(forbidden);
    }
  }
  return finish(response);
}

export const config={matcher:['/((?!api/|_next/|auth/callback|.*\\..*).*)']};
