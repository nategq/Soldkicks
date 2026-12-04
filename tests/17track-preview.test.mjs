import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { parseTrack17Preview } from "../src/lib/17track-preview.ts";

const key = "mock-only-test-secret";
const preview = { VERCEL_ENV: "preview", SOLDKICKS_17TRACK_PREVIEW: "enabled", SOLDKICKS_17TRACK_API_KEY: key };
const shipment = { trackingNumber: "TEST1234567", carrierCode: 21051 };
const event = {
  event: "TRACKING_UPDATED",
  data: {
    number: shipment.trackingNumber, carrier: shipment.carrierCode,
    track_info: { latest_status: { status: "Delivered" }, latest_event: { time_utc: "2026-01-04T12:00:00Z", location: "private" } },
    consignee: "Never expose this field",
  },
};
const encode = value => Buffer.from(JSON.stringify(value));
const sign = raw => createHash("sha256").update(raw).update("/").update(key).digest("hex");

test("authenticates exact signed bytes and only extracts allowlisted shipment facts", () => {
  const raw = encode(event);
  assert.deepEqual(parseTrack17Preview(raw, sign(raw), shipment, preview), {
    ...shipment, status: "Delivered", observedAt: "2026-01-04T12:00:00.000Z",
  });
  assert.equal(parseTrack17Preview(Buffer.concat([raw, Buffer.from(" ")]), sign(raw), shipment, preview), null);
  assert.equal(parseTrack17Preview(raw, "x".repeat(64), shipment, preview), null);
  assert.equal(parseTrack17Preview(raw, null, shipment, preview), null);
});

test("disabled by default, refuses production and requires exact carrier and tracking", () => {
  const raw = encode(event);
  for (const env of [{}, { ...preview, VERCEL_ENV: "production" }, { ...preview, SOLDKICKS_17TRACK_PREVIEW: undefined }, { ...preview, SOLDKICKS_17TRACK_API_KEY: undefined }]) {
    assert.equal(parseTrack17Preview(raw, sign(raw), shipment, env), null);
  }
  for (const expected of [{ ...shipment, carrierCode: 42 }, { ...shipment, trackingNumber: "ANOTHER" }]) {
    assert.equal(parseTrack17Preview(raw, sign(raw), expected, preview), null);
  }
});

test("rejects oversized and ambiguous provision data, and impossible dates", () => {
  const raw = Buffer.alloc(256 * 1024 + 1, 32);
  assert.equal(parseTrack17Preview(raw, sign(raw), shipment, preview), null);
  const invalidTime = structuredClone(event);
  invalidTime.data.track_info.latest_event.time_utc = "2026-02-30T12:00:00Z";
  const future = structuredClone(event);
  future.data.track_info.latest_event.time_utc = "2099-01-01T00:00:00Z";
  for (const value of [{ ...event, event: "TRACKING_STOPPED" }, { ...event, data: { accepted: [event.data] } }, invalidTime, future]) {
    const bytes = encode(value);
    assert.equal(parseTrack17Preview(bytes, sign(bytes), shipment, preview), null);
  }
});
