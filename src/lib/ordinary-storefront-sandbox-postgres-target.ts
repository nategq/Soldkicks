import 'server-only';

const sandboxRef='uorfkmptxsgwdkezacyc';
type StorefrontSession='sk_sb_storefront_capture_session'|'sk_sb_storefront_confirm_session'|'sk_sb_storefront_order_session';

// Adapters must first verify the exact protected Preview and Sandbox project.
// Supavisor session mode uses user.projectRef for routing; PostgreSQL still
// sees the original restricted role. Do not accept a caller-provided host.
export function ordinaryStorefrontSandboxPostgresTarget(env:NodeJS.ProcessEnv,session:StorefrontSession) {
  const transport=env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_DB_TRANSPORT;
  if (transport===undefined||transport==='direct')
    return {host:`db.${sandboxRef}.supabase.co`,port:5432,database:'postgres',user:session} as const;
  if (transport==='session_pooler')
    return {host:'aws-0-us-east-2.pooler.supabase.com',port:5432,database:'postgres',user:`${session}.${sandboxRef}`} as const;
  return null;
}
