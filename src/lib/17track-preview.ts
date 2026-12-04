import { createHash, timingSafeEqual } from "node:crypto";

// 17TRACK v2.4 signs the raw request bytes, then "/" and its API key.
// This Preview parser deliberately has no registration client or payout side effects.
const MAX_BODY_BYTES = 256 * 1024;
const DISPLAY_STATUSES = [
  "InfoReceived", "InTransit", "Expired", "AvailableForPickup", "OutForDelivery",
  "DeliveryFailure", "Delivered", "Exception", "NotFound",
] as const;
type DisplayStatus = (typeof DISPLAY_STATUSES)[number];

export type Track17Update = {
  trackingNumber: string;
  carrierCode: number;
  status: DisplayStatus;
  observedAt: string;
};

type PreviewConfig = Partial<Record<
  "VERCEL_ENV" | "SOLDKICKS_17TRACK_PREVIEW" | "SOLDKICKS_17TRACK_API_KEY", string
>>;
type ExpectedShipment = { trackingNumber: string; carrierCode: number };

function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  return value as Record<string, unknown>;
}

export function parseTrack17Preview(
  raw: Uint8Array,
  signature: string | null,
  shipment: ExpectedShipment,
  env: PreviewConfig = { VERCEL_ENV: process.env.VERCEL_ENV, SOLDKICKS_17TRACK_PREVIEW: process.env.SOLDKICKS_17TRACK_PREVIEW, SOLDKICKS_17TRACK_API_KEY: process.env.SOLDKICKS_17TRACK_API_KEY },
): Track17Update | null {
  const key = env.SOLDKICKS_17TRACK_API_KEY;
  if (env.VERCEL_ENV !== "preview" || env.SOLDKICKS_17TRACK_PREVIEW !== "enabled"
    || !key || key.length > 512 || /\s/u.test(key) || !raw.length || raw.length > MAX_BODY_BYTES
    || !signature || !/^[a-f0-9]{64}$/iu.test(signature)) return null;

  const calculated = createHash("sha256").update(raw).update("/").update(key).digest();
  if (!timingSafeEqual(calculated, Buffer.from(signature, "hex"))) return null;

  try {
    const message = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
    if (message?.event !== "TRACKING_UPDATED") return null;
    const data = record(message.data);
    if (!data || typeof data.number !== "string" || !/^[A-Za-z0-9]{4,80}$/u.test(data.number)
      || data.number !== shipment.trackingNumber || !Number.isSafeInteger(data.carrier)
      || typeof data.carrier !== "number" || data.carrier <= 0 || data.carrier !== shipment.carrierCode) return null;

    const info = record(data.track_info);
    const status = record(info?.latest_status)?.status;
    const receivedAt = record(info?.latest_event)?.time_utc;
    if (!DISPLAY_STATUSES.includes(status as DisplayStatus) || typeof receivedAt !== "string"
      || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/u.test(receivedAt)) return null;
    const epoch = Date.parse(receivedAt);
    if (!Number.isFinite(epoch) || epoch > Date.now() + 5 * 60 * 1000
      || new Date(epoch).toISOString().slice(0, 19) !== receivedAt.slice(0, 19)) return null;
    return { trackingNumber: data.number, carrierCode: data.carrier, status: status as DisplayStatus, observedAt: new Date(epoch).toISOString() };
  } catch {
    return null;
  }
}
