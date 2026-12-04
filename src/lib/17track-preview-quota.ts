import { createHash, createHmac } from "node:crypto";

type Env = Partial<Record<"VERCEL_ENV" | "SOLDKICKS_17TRACK_PREVIEW" | "SOLDKICKS_17TRACK_API_KEY" |
  "SOLDKICKS_17TRACK_FREE_ONLY_VERIFIED" | "SOLDKICKS_17TRACK_QUOTA_HASH_KEY", string>>;
type Claim = (args: { p_key_fingerprint: string; p_tracking_fingerprint: string }) =>
  PromiseLike<{ data: unknown; error: unknown }>;

// This only claims a permit. No provider request or retry is wired in this draft.
export async function claimTrack17PreviewFreePermit(
  trackingNumber: string,
  claim: Claim,
  env: Env = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    SOLDKICKS_17TRACK_PREVIEW: process.env.SOLDKICKS_17TRACK_PREVIEW,
    SOLDKICKS_17TRACK_API_KEY: process.env.SOLDKICKS_17TRACK_API_KEY,
    SOLDKICKS_17TRACK_FREE_ONLY_VERIFIED: process.env.SOLDKICKS_17TRACK_FREE_ONLY_VERIFIED,
    SOLDKICKS_17TRACK_QUOTA_HASH_KEY: process.env.SOLDKICKS_17TRACK_QUOTA_HASH_KEY,
  },
): Promise<boolean> {
  const key = env.SOLDKICKS_17TRACK_API_KEY;
  const hashKey = env.SOLDKICKS_17TRACK_QUOTA_HASH_KEY;
  if (env.VERCEL_ENV !== "preview" || env.SOLDKICKS_17TRACK_PREVIEW !== "enabled"
    || env.SOLDKICKS_17TRACK_FREE_ONLY_VERIFIED !== "yes"
    || !key || key.length > 512 || /\s/u.test(key) || !hashKey
    || !/^[a-f0-9]{64}$/u.test(hashKey) || !/^[a-z0-9]{4,80}$/iu.test(trackingNumber)) return false;

  try {
    const result = await claim({
      p_key_fingerprint: createHash("sha256").update(key).digest("hex"),
      // Deliberately exclude carrier: switching carrier cannot claim the same number again.
      p_tracking_fingerprint: createHmac("sha256", Buffer.from(hashKey, "hex"))
        .update(trackingNumber.toUpperCase()).digest("hex"),
    });
    return result.error === null && result.data === true;
  } catch {
    return false;
  }
}
