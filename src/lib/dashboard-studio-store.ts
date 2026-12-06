import 'server-only';
import {communityEnabled} from './community-environment';
import {footwearLibraryEnabled} from './footwear-library-rollout';
import type {SupabaseClient} from '@supabase/supabase-js';
import {dashboardDefaults,dashboardModules,normalizeDashboardPreferences,type DashboardKind} from './dashboard-studio';

export async function loadDashboardStudio(client:SupabaseClient,userId:string,kind:DashboardKind,canTrade=false){
  const {data,error}=await client.from('dashboard_studio_preferences')
    .select('theme,module_order,pinned,hidden,background_webp').eq('user_id',userId).eq('kind',kind).maybeSingle();
  if(error)return null; // Preview and upgrades remain usable before the additive migration.
  const preferences=data?normalizeDashboardPreferences({
    theme:data.theme,order:data.module_order,pinned:data.pinned,hidden:data.hidden,
  },kind):normalizeDashboardPreferences(dashboardDefaults,kind);
  return {kind,preferences,modules:dashboardModules(kind,userId,canTrade,{chat:communityEnabled(),library:footwearLibraryEnabled()}),
    image:typeof data?.background_webp==='string'&&/^[A-Za-z0-9+/]+={0,2}$/.test(data.background_webp)?data.background_webp:null};
}
