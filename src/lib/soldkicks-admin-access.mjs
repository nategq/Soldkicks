// Call only on the user returned by verified server-side Supabase Auth.
// Never treat seller verification, profile fields, or client metadata as admin authority.
const db='https://aloahvgxogdhyflipppr.supabase.co';
const site='https://soldkicks.com';
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const normalize=(value)=>typeof value==='string'?value.trim().toLowerCase():'';
const canonical=(value)=>typeof value==='string'?value.replace(/\/$/,''):'';

/** @param {Readonly<Record<string,string|undefined>>} env */
export function pinnedSoldKicksProductionAdmin(env=process.env){
  if(env.VERCEL_ENV!=='production'||canonical(env.NEXT_PUBLIC_SUPABASE_URL)!==db||
    canonical(env.NEXT_PUBLIC_APP_URL)!==site)return null;
  const id=normalize(env.SOLDKICKS_PRODUCTION_ADMIN_PROFILE_ID);
  return uuid.test(id)?id:null;
}

/**
 * Return the already-authorized actor's address for service-role audit RPCs, never the
 * configured legacy email on production. Production and live-database previews fail closed.
 * @param {{id?:string|null,email?:string|null,email_confirmed_at?:string|null}|null|undefined} user
 * @param {Readonly<Record<string,string|undefined>>} env
 */
export function soldKicksAdminEmail(user,env=process.env){
  if(!user?.email_confirmed_at)return null;
  const email=normalize(user.email);
  if(!email)return null;
  if(env.VERCEL_ENV==='production'||canonical(env.NEXT_PUBLIC_SUPABASE_URL)===db){
    const id=pinnedSoldKicksProductionAdmin(env);
    return id&&normalize(user.id)===id?email:null;
  }
  return email===normalize(env.ADMIN_EMAIL)?email:null;
}

/**
 * @param {{id?:string|null,email?:string|null,email_confirmed_at?:string|null}|null|undefined} user
 * @param {Readonly<Record<string,string|undefined>>} env
 */
export function hasSoldKicksAdminAccess(user,env=process.env){
  return Boolean(soldKicksAdminEmail(user,env));
}
