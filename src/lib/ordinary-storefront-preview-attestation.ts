import 'server-only';
import {ordinaryAuctionSandboxTargetEnabled} from './ordinary-auction-preflight';

const projectId = 'prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx';
const databaseRef = 'uorfkmptxsgwdkezacyc';
export const storefrontPreviewAttestationRpc = 'ordinary_storefront_sandbox_attested_v1';
type Locator = Readonly<{origin:string; projectId:string; deploymentId:string; gitSha:string}>;
export type OrdinaryStorefrontProtectedPreview = Locator & Readonly<{databaseRef:string; protectedPreview:true}>;
type ReadArgs = Readonly<{p_origin:string; p_project_id:string; p_deployment_id:string; p_git_sha:string}>;

export function ordinaryStorefrontPreviewLocator(env: NodeJS.ProcessEnv): Locator|null {
  if (!ordinaryAuctionSandboxTargetEnabled(env) || env.VERCEL_PROJECT_ID !== projectId
    || !/^dpl_[A-Za-z0-9]{16,100}$/.test(env.VERCEL_DEPLOYMENT_ID??'')
    || !/^[a-f0-9]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA??'')) return null;
  return {origin:'https://'+env.VERCEL_URL,projectId,
    deploymentId:env.VERCEL_DEPLOYMENT_ID!,gitSha:env.VERCEL_GIT_COMMIT_SHA!};
}

// Env supplies coordinates only. The result must come from the separate,
// expiring owner-recorded attestation in the fixed Sandbox database.
export async function readOrdinaryStorefrontProtectedPreview(
  env: NodeJS.ProcessEnv, read: (args:ReadArgs)=>PromiseLike<{data:unknown;error:unknown}>,
): Promise<OrdinaryStorefrontProtectedPreview|null> {
  const target = ordinaryStorefrontPreviewLocator(env);
  if (!target) return null;
  try {
    const {data,error} = await read({p_origin:target.origin,p_project_id:target.projectId,
      p_deployment_id:target.deploymentId,p_git_sha:target.gitSha});
    return !error && data === true ? {...target,databaseRef,protectedPreview:true} : null;
  } catch {
    return null;
  }
}

export function readOrdinaryStorefrontProtectedPreviewFromSandbox() {
  return readOrdinaryStorefrontProtectedPreview(process.env,async args => {
    const client = await (await import('./server')).db();
    return client.rpc(storefrontPreviewAttestationRpc,args);
  });
}
