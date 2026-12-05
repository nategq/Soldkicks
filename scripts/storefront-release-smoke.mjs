import assert from 'node:assert/strict';

const origin = new URL(process.argv[2] ?? 'https://soldkicks.com');
const release = process.argv.includes('--release');
if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash ||
    origin.username || origin.password ||
    !/^(soldkicks\.com|soldkicks-[a-z0-9-]+\.vercel\.app)$/.test(origin.hostname)) {
  throw new Error('Use the SoldKicks HTTPS homepage, without credentials, paths or parameters.');
}

const checks = [
  { path: '/', status: 200, include: /SoldKicks Official Drops/i },
  { path: '/marketplace', status: 200, include: /Marketplace/i },
  { path: '/scan', status: 200, include: /SmartScan/i },
  { path: '/releases', status: 200, include: /DropWatch/i },
  { path: '/profile', status: [302, 303, 307, 308], location: '/login' },
  { path: '/footwear-library', status: release ? 200 : 404,
    include: release ? /Discover Any Pair\. Find Your Pair\./ : undefined,
    exclude: release ? /The Footwear Library is temporarily unavailable|Brand inventory is temporarily unavailable/i : undefined },
];
if (release) checks.push(
  { path: '/footwear-library?q=KJ3051', status: 200, include: /KJ3051/i,
    exclude: /The Footwear Library is temporarily unavailable|No verified footwear matches/i },
);

let failed = false;
for (const {path, status, include, exclude, location} of checks) {
  try {
    const result = await fetch(new URL(path, origin), {
      cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(20_000),
      headers: { accept: 'text/html' },
    });
    assert.ok([status].flat().includes(result.status), 'unexpected HTTP ' + result.status);
    if (location) {
      const address=new URL(result.headers.get('location') ?? '/', origin);
      assert.equal(address.origin,origin.origin,'cross-origin sign-in redirect');
      assert.equal(address.pathname,location,'incorrect sign-in route');
    }
    if (include || exclude) {
      const page=await result.text();
      if (include) assert.match(page,include,'expected feature marker is missing');
      if (exclude) assert.doesNotMatch(page,exclude,'feature reports an unavailable result');
    }
    console.log('PASS', path, result.status);
  } catch (error) {
    // Do not print response bodies, signed URLs, headers or login/checkout state.
    console.error('FAIL', path, error instanceof assert.AssertionError ? error.message.split('\n')[0] : 'request failed');
    failed = true;
  }
}
if (failed) process.exitCode = 1;
