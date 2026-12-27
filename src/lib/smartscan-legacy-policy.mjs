// Legacy POST /api/smartscan cost gate (Phase 11 G4).
// The route has no UI caller (the public scanner covers seller scanning) and
// was previously enabled by the mere presence of GEMINI_API_KEY, with no
// quota, consent, country, or budget check. It now stays closed unless the
// owner explicitly sets SMARTSCAN_LEGACY_GEMINI=enabled. Presence of a key
// alone never enables it, and the optional external CLIP endpoint branch is
// behind the same gate.
/** @param {Readonly<Record<string,string|undefined>>} env */
export function legacySmartScanEnabled(env=process.env){
  return env.SMARTSCAN_LEGACY_GEMINI==='enabled';
}
/**
 * The legacy Gemini key is only readable while the gate is open, so no other
 * code path can spend against it by accident.
 * @param {Readonly<Record<string,string|undefined>>} env
 */
export function legacyGeminiKey(env=process.env){
  if(!legacySmartScanEnabled(env))return null;
  const key=env.GEMINI_API_KEY?.trim();
  return key?key:null;
}
