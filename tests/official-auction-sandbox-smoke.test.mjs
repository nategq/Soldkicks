import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const script = new URL('../scripts/official-auction-sandbox-smoke.mjs', import.meta.url);
function invoke(args, additions = {}) {
  const env = { PATH: process.env.PATH, STRIPE_SECRET_KEY: ['sk','test','genericIgnored'].join('_'), ...additions };
  return spawnSync(process.execPath, [script.pathname, ...args], { env, encoding:'utf8' });
}

test('dry run and default never require Stripe to be initialized', () => {
  for (const params of [[], ['--dry-run']]) {
    const result = invoke(params);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /no API calls/);
  }
});

test('active smoke requires dedicated options, never falls back to generic keys and never exposes a key', () => {
  const liveSentinel = ['sk','live','secretSentinel'].join('_');
  const result = invoke(['--run-dedicated-sandbox'], { VERCEL_ENV: 'preview', OFFICIAL_AUCTION_SANDBOX: 'enabled',
    OFFICIAL_AUCTION_SANDBOX_SMOKE_CONFIRM: 'synthetic-fixtures-only', OFFICIAL_AUCTION_SANDBOX_STRIPE_KEY: liveSentinel,
    OFFICIAL_AUCTION_SANDBOX_STRIPE_PLATFORM: 'acct_pinned' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /BLOCKED/);
  assert.equal((result.stdout + result.stderr).includes(liveSentinel), false);
  assert.equal(invoke(['--run-dedicated-sandbox']).status, 2);
  assert.equal(invoke(['--run-dedicated-sandbox','--live']).status, 2);
});
