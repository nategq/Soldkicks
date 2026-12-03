import 'server-only';
import {notFound} from 'next/navigation';
import {viewer} from './server';

export async function requireAdministrator() {
  const user=await viewer();
  const allowed=process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if(!allowed || !user?.email_confirmed_at || user.email?.toLowerCase()!==allowed) notFound();
  return user;
}
