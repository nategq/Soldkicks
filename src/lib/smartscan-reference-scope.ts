/** Approved reference views are a read-only index, independent of community learning. */
export function smartScanApprovedReferencesEnabled(env:Record<string,string|undefined>=process.env){
 const url=env.NEXT_PUBLIC_SUPABASE_URL;
 return (env.VERCEL_ENV==='production'&&url==='https://aloahvgxogdhyflipppr.supabase.co')
   ||(env.VERCEL_ENV==='preview'&&url==='https://uorfkmptxsgwdkezacyc.supabase.co');
}
