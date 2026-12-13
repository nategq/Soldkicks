import {Client} from 'pg';
import {db,viewer} from '@/lib/server';
import {ordinaryStorefrontPreviewLocator,storefrontPreviewAttestationRpc} from '@/lib/ordinary-storefront-preview-attestation';
import {checkOrdinaryStorefrontSandboxWorkerDatabaseRoles} from '@/lib/ordinary-storefront-sandbox-worker-role-probe';

export const runtime='nodejs';
export const dynamic='force-dynamic';

const path='/api/sandbox/ordinary-storefront/check-worker-roles';
const actorId=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const headers={'Cache-Control':'no-store'};
const reply=(status:number)=>new Response(null,{status,headers});

// This verifies the hosted restricted DB logins without dispatch, Stripe,
// a fixture, or any row write. Not available to non-operators or Production.
export async function POST(request:Request) {
  const env=process.env;
  const target=ordinaryStorefrontPreviewLocator(env);
  const operator=env.SOLDKICKS_ORDINARY_STOREFRONT_SANDBOX_ORDER_OPERATOR_ID;
  const url=new URL(request.url);
  if (!target||!operator||!actorId.test(operator)||url.origin!==target.origin||url.pathname!==path
    ||request.headers.get('origin')!==target.origin||url.search) return reply(404);
  if (request.body!==null) return reply(400);
  try {
    const actor=await viewer();
    if (actor?.id!==operator||!actor.email_confirmed_at) return reply(404);
    const proof=await checkOrdinaryStorefrontSandboxWorkerDatabaseRoles(env,
      async args=>(await db()).rpc(storefrontPreviewAttestationRpc,args),async config=>{
        const client=new Client(config);
        try {await client.connect();} catch {
          try {await client.end();} catch {/* discard client */}
          throw new Error('Sandbox worker database unavailable');
        }
        return {query:(sql,values)=>client.query(sql,values),end:()=>client.end()};
      });
    return proof?Response.json(proof,{headers}):reply(404);
  } catch {
    return reply(503);
  }
}
