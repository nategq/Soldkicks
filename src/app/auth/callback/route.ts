import {db,origin} from '@/lib/server';

export async function GET(request:Request) {
  const code=new URL(request.url).searchParams.get('code');
  if (code) {
    const {error}=await (await db()).auth.exchangeCodeForSession(code);
    if (!error) return Response.redirect(origin()+'/profile');
  }
  return Response.redirect(origin()+'/login?error=callback');
}
