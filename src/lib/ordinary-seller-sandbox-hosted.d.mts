export type OrdinarySandboxViewer = {id:string;emailVerified:boolean;isAnonymous:boolean};
type Native = {request?:Request;verifiedSession?:()=>Promise<unknown>};
export type HostedOrdinarySandboxDeps = Native & {
  env?: NodeJS.ProcessEnv;
  viewer: () => Promise<OrdinarySandboxViewer|null>;
  stripeFactory: (key:string) => unknown;
  transport?: typeof fetch;
  now?: () => number;
};
export const ordinarySandboxLedgerRole: 'soldkicks_ordinary_sandbox_runtime';
export function ordinarySandboxLedgerTokenOK(token:string|undefined,actor:string|undefined,now?:number):boolean;
export function hostedOrdinarySandboxHandler(deps:HostedOrdinarySandboxDeps):(request:Request)=>Promise<Response>|Response;

export function ordinarySandboxHostedAvailable(env?:NodeJS.ProcessEnv,at?:number):boolean;


export function hostedOrdinarySandboxPublicationGateway(deps?:Native & {
  env?:NodeJS.ProcessEnv;
  now?:()=>number;
  transport?:typeof fetch;
}):{origin:string;actor:string;lifecycle:boolean;call(actor:string,op:'list'|'publish'|'edit'|'remove',payload?:{p_item?:unknown;p_id?:string;p_revision?:number}):Promise<{state:string;listing?:unknown}|null>}|null;


export function ordinaryPublicKey(env?:NodeJS.ProcessEnv):string|null;
