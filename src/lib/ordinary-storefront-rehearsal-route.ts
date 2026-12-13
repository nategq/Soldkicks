import 'server-only';
import {ordinaryStorefrontPreviewLocator,type OrdinaryStorefrontProtectedPreview} from './ordinary-storefront-preview-attestation';

const path = '/api/sandbox/ordinary-storefront/listings';
const bodyLimit = 32_768;
type Stage = (raw: unknown, origin: string, evidence: OrdinaryStorefrontProtectedPreview) =>
  Promise<{id:string; scheduled:boolean; state:'sandbox_rehearsal'}|null>;

function response(status:number, body: object) {
  return Response.json(body,{status,headers:{'Cache-Control':'private, no-store'}});
}

async function readForm(request:Request): Promise<unknown> {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')??'')) return null;
  const size = request.headers.get('content-length');
  if (size !== null && (!/^[0-9]+$/.test(size) || Number(size) > bodyLimit)) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder('utf-8',{fatal:true});
  let total = 0, body = '';
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      total += value.length;
      if (total > bodyLimit) {await reader.cancel(); return null;}
      body += decoder.decode(value,{stream:true});
    }
    return JSON.parse(body+decoder.decode());
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export async function handleOrdinaryStorefrontRehearsalPost(
  request: Request, env: NodeJS.ProcessEnv,
  readAttestation: () => Promise<OrdinaryStorefrontProtectedPreview|null>,
  stage: Stage,
) {
  const target = ordinaryStorefrontPreviewLocator(env);
  const url = new URL(request.url);
  if (!target || env.ORDINARY_STOREFRONT_REHEARSAL_ROUTE !== '1'
    || env.ORDINARY_STOREFRONT_SIGNED_DB_BRIDGE !== '1'
    || request.method !== 'POST' || url.origin !== target.origin || url.pathname !== path || url.search
    || request.headers.get('origin') !== target.origin)
    return response(404,{error:'Not found'});

  try {
    const proof = await readAttestation();
    if (proof?.protectedPreview !== true || proof.databaseRef !== 'uorfkmptxsgwdkezacyc'
      || proof.origin !== target.origin || proof.projectId !== target.projectId
      || proof.deploymentId !== target.deploymentId || proof.gitSha !== target.gitSha)
      return response(404,{error:'Not found'});

    const raw = await readForm(request);
    if (raw === null) return response(400,{error:'Invalid request data'});
    const result = await stage(raw,target.origin,proof);
    return result?.scheduled === true
      ? response(201,result)
      : response(400,{error:'This Sandbox listing could not be created'});
  } catch {
    // Never return or log provider errors, account data or proof material.
    return response(503,{error:'Sandbox listing service is unavailable'});
  }
}
