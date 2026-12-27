import { admin, requireMarketplaceAccess, viewer } from '@/lib/server';
import { stagedPilotAdoption } from '@/lib/soldkicks-pilot-adoption-review.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function POST(req: Request) {
  return stagedPilotAdoption({
    env: process.env,
    async viewer() {
      const user = await viewer();
      return user ? { id: user.id, emailVerified: Boolean(user.email_confirmed_at), isAnonymous: user.is_anonymous !== false } : null;
    },
    async mayEnroll(id: string) {
      await requireMarketplaceAccess(id, true);
      return true;
    },
    async record(id: string, consent: string) {
      const { data, error } = await admin().rpc('soldkicks_request_pilot_seller_adoption', { p_actor: id, p_consent: consent });
      return !error && data === true;
    }
  })(req);
}
