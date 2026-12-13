const sandboxSupabaseUrl='https://uorfkmptxsgwdkezacyc.supabase.co';
const soldKicksPreviewHost=/^soldkicks-[a-z0-9-]+-extra-a4a9\.vercel\.app$/;

// Email redemption writes host-scoped auth cookies. Return to the exact
// protected deployment that issued them, not the shared staging app URL.
export function authLinkOrigin(requestUrl:string,canonicalOrigin:string,env:NodeJS.ProcessEnv=process.env) {
  const host=env.VERCEL_URL;
  if(env.VERCEL_ENV==='preview'&&env.NEXT_PUBLIC_SUPABASE_URL===sandboxSupabaseUrl&&
    host&&soldKicksPreviewHost.test(host)&&new URL(requestUrl).origin===`https://${host}`) {
    return `https://${host}`;
  }
  return canonicalOrigin;
}
