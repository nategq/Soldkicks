import { test } from "node:test";
import assert from "node:assert/strict";
import { claimTrack17PreviewFreePermit } from "../src/lib/17track-preview-quota.ts";

const config = { VERCEL_ENV: "preview", SOLDKICKS_17TRACK_PREVIEW: "enabled", SOLDKICKS_17TRACK_FREE_ONLY_VERIFIED: "yes",
  SOLDKICKS_17TRACK_API_KEY: "mock-secret", SOLDKICKS_17TRACK_QUOTA_HASH_KEY: "fa".repeat(32) };

test("only verified Preview with valid inputs reaches the private permit ledger", async () => {
  let calls = 0;
  const claim = async () => { calls++; return { data: true, error: null }; };
  assert.equal(await claimTrack17PreviewFreePermit("TEST123", claim, { ...config, VERCEL_ENV: "production" }), false);
  assert.equal(await claimTrack17PreviewFreePermit("TEST123", claim, { ...config, SOLDKICKS_17TRACK_FREE_ONLY_VERIFIED: "no" }), false);
  assert.equal(await claimTrack17PreviewFreePermit("TEST 123", claim, config), false);
  assert.equal(calls, 0);
});

test("case variants share a permit identity and database uncertainty never retries", async () => {
  const seen = [];
  const claim = async args => {
    seen.push(args);
    return { data: seen.length === 1, error: null };
  };
  assert.equal(await claimTrack17PreviewFreePermit("TEST123", claim, config), true);
  assert.equal(await claimTrack17PreviewFreePermit("test123", claim, config), false);
  assert.deepEqual(seen[0], seen[1]);
  assert.equal(JSON.stringify(seen).includes("TEST123"), false);
  let calls = 0;
  assert.equal(await claimTrack17PreviewFreePermit("OTHER1234", async () => { calls++; throw Error("timeout"); }, config), false);
  assert.equal(await claimTrack17PreviewFreePermit("OTHER1234", async () => ({ data: true, error: {} }), config), false);
  assert.equal(calls, 1);
});
