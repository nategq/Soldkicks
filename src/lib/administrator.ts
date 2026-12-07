import 'server-only';
import {hasSoldKicksAdminAccess} from './soldkicks-admin-access.mjs';
import {notFound} from 'next/navigation';
import {viewer} from './server';

export async function requireAdministrator() {
  const user=await viewer();
  if(!user||!hasSoldKicksAdminAccess(user)) notFound();
  return user;
}
