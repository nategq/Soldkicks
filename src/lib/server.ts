import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { StreamClient } from '@stream-io/node-sdk';
import Stripe from 'stripe';
import { ZodError } from 'zod';

export function configured() {
  return Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
}

export async function db() {
  const jar = await cookies();
  return createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => jar.getAll(),
      setAll(values) {
        try { values.forEach(({name,value,options}) => jar.set(name,value,options)); }
        catch { /* Read-only server components refresh through the proxy. */ }
      },
    },
  });
}

export function admin() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: {persistSession:false, autoRefreshToken:false},
  });
}

export async function viewer() {
  if (!configured()) return null;
  const {data} = await (await db()).auth.getUser();
  return data.user;
}

export function origin() {
  return new URL(process.env.NEXT_PUBLIC_APP_URL!).origin;
}

export const video = () => new StreamClient(process.env.STREAM_API_KEY!,process.env.STREAM_API_SECRET!);
export function stripe() {
  const key = process.env.STRIPE_SECRET_KEY;
  const mode = process.env.STRIPE_MODE === 'live' ? 'live' : 'test';
  if (!key || !key.startsWith('sk_'+mode+'_')) throw new Error('Stripe key does not match the configured mode');
  return new Stripe(key);
}

export class RequestError extends Error {
  constructor(message: string, readonly status=400) { super(message); }
}

export function endpoint(run: (request: Request) => Promise<unknown>, allowGuest=false) {
  return async (request: Request) => {
    try {
      if (request.headers.get('origin') !== origin()) throw new RequestError('Invalid request origin',403);
      const user = await viewer();
      if (!user && !allowGuest) throw new RequestError('Log in to continue',401);
      return Response.json(await run(request));
    } catch (error) {
      if (error instanceof RequestError) return Response.json({error:error.message},{status:error.status});
      if (error instanceof ZodError || error instanceof SyntaxError) return Response.json({error:'Invalid request data'},{status:400});
      console.error(error);
      return Response.json({error:'Service unavailable. Please try again.'},{status:503});
    }
  };
}

export async function account() {
  const user = await viewer();
  if (!user) throw new RequestError('Log in to continue',401);
  const {data,error} = await admin().from('marketplace_profiles').select('*').eq('id',user.id).single();
  if (error) throw error;
  return data;
}
