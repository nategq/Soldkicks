import 'server-only';
import {createHmac,randomUUID} from 'node:crypto';
import {ordinaryStorefrontPreviewLocator,type OrdinaryStorefrontProtectedPreview} from './ordinary-storefront-preview-attestation';
import {ordinaryAccountId,ordinaryTermsVersion} from './ordinary-buy-now-onboarding';

const databaseRef = 'uorfkmptxsgwdkezacyc';
const branch = 'soldkicks/ordinary-auction-review';
const rpcName = 'ordinary_storefront_sandbox_bridge_v1';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const roleSecret = /^[0-9a-f]{64}$/;
const sandboxPlatform = 'acct_1UhOA1LgC2aFSiLC';
type Operation = 'binding'|'photo'|'create';
type Meta = OrdinaryStorefrontProtectedPreview;
type RpcReply = Readonly<{data: unknown; error: unknown}>;
type User = Readonly<{id: string; email_confirmed_at?: string; is_anonymous?: boolean}>;
type Seller = Readonly<{user_id: string; stripe_account_id: string; terms_version: string; livemode: false; ready: true}>;
type AuthenticatedClient = Readonly<{
  auth: {getUser: () => Promise<{data:{user:User|null};error:unknown}>};
  rpc: (fn: typeof rpcName, args: SignedRequest) => PromiseLike<RpcReply>;
  storage: {from: (bucket: 'sneaker-photos') => {getPublicUrl: (path:string) => {data:{publicUrl:string}}}};
}>;
type SignedRequest = {
  p_operation: Operation; p_origin:string; p_deployment_id:string; p_git_sha:string; p_issued_at:number; p_nonce:string;
  p_starts_at:string; p_duration:number; p_payload:string; p_signature:string;
};
type ListingWrite = Readonly<{p_item: object; p_starts_at: string; p_duration_seconds: number}>;

function parseSeller(row: unknown, actor: string): Seller|null {
  if (!row || typeof row !== 'object') return null;
  const s = row as Record<string,unknown>;
  if (s.user_id !== actor || s.livemode !== false || s.ready !== true || s.terms_version !== ordinaryTermsVersion
    || typeof s.stripe_account_id !== 'string' || !ordinaryAccountId.test(s.stripe_account_id)
    || s.stripe_account_id === sandboxPlatform) return null;
  return {user_id:actor,stripe_account_id:s.stripe_account_id,terms_version:ordinaryTermsVersion,livemode:false,ready:true};
}

// No client is created until the separately verified provider/deployment
// evidence and exact branch/host/DB/test flags agree. All operations use
// the same end-user JWT, never a service-role client.
export function ordinaryStorefrontSignedBridgePort(
  env: NodeJS.ProcessEnv, readProtectedPreview: () => Promise<Meta|null>,
  userClient: () => Promise<AuthenticatedClient>,
) {
  return {
    getVerifiedSession: async () => {
      const key = env.SOLDKICKS_ORDINARY_STOREFRONT_ACTOR_HMAC;
      const target = ordinaryStorefrontPreviewLocator(env);
      if (!target || env.ORDINARY_STOREFRONT_SIGNED_DB_BRIDGE !== '1' || !key || !roleSecret.test(key)) return null;
      const {origin,projectId,deploymentId,gitSha}=target;
      const evidence = await readProtectedPreview();
      if (evidence?.protectedPreview !== true || evidence.origin !== origin || evidence.databaseRef !== databaseRef
        || evidence.projectId !== projectId || evidence.deploymentId !== deploymentId || evidence.gitSha !== gitSha) return null;
      const client = await userClient();
      const {data,error} = await client.auth.getUser();
      const user = data.user;
      const confirmed = Date.parse(user?.email_confirmed_at ?? '');
      if (error || !user || !uuid.test(user.id) || user.is_anonymous !== false
        || !Number.isFinite(confirmed) || confirmed > Date.now()) return null;

      const actor = user.id;
      async function signedRpc(operation: Operation, payload = '', startsAt = '', duration = 0) {
        const issuedAt = Math.floor(Date.now()/1000), nonce = randomUUID();
        const body = ['soldkicks-ordinary-storefront-bridge-v1',databaseRef,branch,actor,origin,
          projectId,deploymentId,gitSha,operation,String(issuedAt),nonce,startsAt,String(duration),payload].join('\n');
        const signature = createHmac('sha256',Buffer.from(key as string,'hex')).update(body,'utf8').digest('hex');
        const {data: result,error: rpcError} = await client.rpc(rpcName,{
          p_operation:operation,p_origin:origin,p_deployment_id:deploymentId,p_git_sha:gitSha,p_issued_at:issuedAt,p_nonce:nonce,
          p_starts_at:startsAt,p_duration:duration,p_payload:payload,p_signature:signature,
        });
        // Do not log RPC input, proof, or provider error details.
        if (rpcError) throw new Error('Ordinary storefront protected Sandbox RPC is unavailable');
        return result;
      }

      const seller = parseSeller(await signedRpc('binding'),actor);
      if (!seller) return null;
      const bucket = client.storage.from('sneaker-photos');
      return {
        actor:{id:actor,email_confirmed_at:user.email_confirmed_at??null,is_anonymous:false},
        target:{databaseRef,origin,stripeMode:'test',protectedPreview:true},
        seller, writerSubjectId:actor,
        photoReader:{
          exists:async (path:string) => {
            const prefix = actor+'/';
            if (!path.startsWith(prefix) || !/^[A-Za-z0-9_-]+[.](jpg|png|webp)$/.test(path.slice(prefix.length)))
              return {data:false,error:null};
            return {data:await signedRpc('photo',path)===true,error:null};
          },
          getPublicUrl:(path:string) => bucket.getPublicUrl(path),
        },
        insertScheduled:(args:ListingWrite) => signedRpc(
          'create',JSON.stringify(args.p_item),args.p_starts_at,args.p_duration_seconds,
        ),
      };
    },
  };
}

// Existing supported cookie/JWT client, not an admin or bearer supplied by
// the browser. Only the explicitly gated rehearsal route can bind this port.
export function ordinaryStorefrontSignedPreviewPort(readProtectedPreview: () => Promise<Meta|null>) {
  return ordinaryStorefrontSignedBridgePort(process.env,readProtectedPreview,async () => (await import('./server')).db());
}
