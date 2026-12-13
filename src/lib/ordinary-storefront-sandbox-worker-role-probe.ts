import 'server-only';
import {ordinaryStorefrontSandboxPostgresTarget} from './ordinary-storefront-sandbox-postgres-target';
import {readOrdinaryStorefrontProtectedPreview} from './ordinary-storefront-preview-attestation';

const workerRoles={
  confirm:{current:'sk_sb_storefront_confirm_worker',session:'sk_sb_storefront_confirm_session'},
  order:{current:'sk_sb_storefront_order_worker',session:'sk_sb_storefront_order_session'},
} as const;
const checkRoleSql=`select current_user::text as current_role, session_user::text as session_role,
  coalesce((select not (w.rolsuper or w.rolinherit or w.rolcreaterole or w.rolcreatedb or w.rolcanlogin
      or w.rolreplication or w.rolbypassrls or s.rolsuper or s.rolinherit or s.rolcreaterole or s.rolcreatedb
      or not s.rolcanlogin or s.rolreplication or s.rolbypassrls)
    and not exists(select 1 from pg_catalog.pg_auth_members where member=w.oid)
    and (select count(*) from pg_catalog.pg_auth_members where member=s.oid)=1
    and exists (select 1 from pg_catalog.pg_auth_members m where m.member=s.oid and m.roleid=w.oid
      and m.set_option and not m.inherit_option and not m.admin_option)
    from pg_catalog.pg_roles w cross join pg_catalog.pg_roles s where w.rolname=current_user and s.rolname=session_user
  ),false) as role_is_scoped`;
type ConnectSandboxDatabase=(config:Readonly<{host:string;port:number;database:string;user:string;password:string;
  ssl:Readonly<{rejectUnauthorized:true;servername:string;ca:string}>;
  connectionTimeoutMillis:number;query_timeout:number;application_name:string}>)=>Promise<Readonly<{
    query:(sql:string,args?:unknown[])=>Promise<{rows:Record<string,unknown>[]}>;end:()=>Promise<void>}>>;


type PreviewReader=Parameters<typeof readOrdinaryStorefrontProtectedPreview>[1];
type ProbeStatus='verified'|'not_configured'|'not_verified';

// This adapter has no Stripe dependency and cannot dispatch a job or mutate a row.
export async function checkOrdinaryStorefrontSandboxWorkerDatabaseRoles(
  env:NodeJS.ProcessEnv, attestPreview:PreviewReader, connect:ConnectSandboxDatabase,
) {
  if (env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ROLE_PROBE!=='1'
    || env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_CONFIRM==='1'
    || env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_WRITER==='1') return null;
  if (!await readOrdinaryStorefrontProtectedPreview(env,attestPreview)) return null;

  const check=async (lane:keyof typeof workerRoles):Promise<ProbeStatus>=>{
    const role=workerRoles[lane];
    const confirm=lane==='confirm';
    const password=confirm?env.SOLDKICKS_ORDINARY_STOREFRONT_CONFIRM_DB_PASSWORD:env.SOLDKICKS_ORDINARY_STOREFRONT_ORDER_DB_PASSWORD;
    const other=confirm?env.SOLDKICKS_ORDINARY_STOREFRONT_ORDER_DB_PASSWORD:env.SOLDKICKS_ORDINARY_STOREFRONT_CONFIRM_DB_PASSWORD;
    const ca=confirm?env.SOLDKICKS_ORDINARY_STOREFRONT_CAPTURE_DB_CA_PEM:env.SOLDKICKS_ORDINARY_STOREFRONT_ORDER_DB_CA_PEM;
    const target=ordinaryStorefrontSandboxPostgresTarget(env,role.session);
    if (!target||!password||password===other||password===env.SOLDKICKS_ORDINARY_STOREFRONT_CAPTURE_DB_PASSWORD
      ||!/^[A-Za-z0-9_-]{32,128}$/.test(password)||!ca||ca.length>16384
      ||!/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----\r?\n?$/.test(ca)) return 'not_configured';
    try {
      const client=await connect({...target,password,ssl:{rejectUnauthorized:true,servername:target.host,ca},
        connectionTimeoutMillis:3000,query_timeout:4000,application_name:'soldkicks-storefront-role-probe-'+lane});
      try {
        await client.query('begin read only');
        await client.query("set local lock_timeout='700ms'");
        await client.query("set local statement_timeout='2500ms'");
        await client.query("set local idle_in_transaction_session_timeout='4000ms'");
        await client.query('set local role '+role.current);
        const {rows}=await client.query(checkRoleSql);
        const row=rows[0];
        return rows.length===1&&row.current_role===role.current&&row.session_role===role.session
          &&row.role_is_scoped===true?'verified':'not_verified';
      } finally {
        try {await client.query('rollback');} finally {await client.end();}
      }
    } catch {
      return 'not_verified';
    }
  };
  const [confirm,order]=await Promise.all([check('confirm'),check('order')]);
  return {confirm,order};
}
