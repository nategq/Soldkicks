import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const assets = new URL('../supabase/templates/', import.meta.url);
const source = name => readFileSync(new URL('soldkicks-' + name + '.html', assets), 'utf8');
const fragments = {
  'confirm-signup': 'signup',
  'magic-link': 'magiclink',
  'reset-password': 'recovery',
  'invite': 'invite',
};
const urls = html => Array.from(html.matchAll(/href="([^"]+)"/g), ([, href]) => href);

for (const name of Object.keys(fragments)) {
  test(name + ': paid-order design, secure CTA, and no QA or external tracking', () => {
    const html = source(name);
    const authHref = 'https://soldkicks.com/auth/email?type=' + fragments[name] + '#token_hash={{ .TokenHash }}';
    assert.deepEqual(urls(html).filter(link => /ConfirmationURL|token_hash|\.Token/.test(link)), [authHref]);
    assert.ok(urls(html).every(link => link === 'mailto:support@soldkicks.com' || link.startsWith('https://soldkicks.com/')));
    assert.doesNotMatch(html, /<script\b|<iframe\b|<form\b|(?:onerror|onclick)=|sandbox|private test|vercel\.app/i);
    assert.deepEqual(Array.from(html.matchAll(/\bsrc="([^"]+)"/g), ([, src]) => src),
      ['https://soldkicks.com/soldkicks-email-logo.png']);
    for (const design of ['#f4f6fa', '#ffffff', '#006bb6', '#f58426', '#142036', 'Arial,sans-serif',
      'name="viewport"', 'max-width:540px', 'width="190" height="96" alt="SoldKicks"', 'Contact SoldKicks Support']) {
      assert.ok(html.includes(design), 'missing ' + design);
    }
  });
}

test('registration keeps separate buyer and seller welcome paths and mailbox guidance', () => {
  const html = source('confirm-signup');
  assert.match(html, /\.Data\.signup_intent/);
  for (const path of ['/sell/studio', '/sell/post', '/marketplace', '/releases', '/profile/mail/setup',
    '/profile/mail', '/faq#soldkicks-mail', '/terms', '/privacy']) {
    assert.ok(urls(html).includes('https://soldkicks.com' + path));
  }
});

test('the welcome email includes Stripe inbox and authenticator instructions only for sellers', () => {
  const html = source('confirm-signup');
  const sellerBranch = /\{\{ if eq \(printf "%s" \.Data\.signup_intent\) "seller" \}\}([\s\S]*?)\{\{ end \}\}/g;
  const sellerCopy = Array.from(html.matchAll(sellerBranch), ([, branch]) => branch.split('{{ else }}')[0]).join(' ');
  const buyerCopy = html.replace(sellerBranch, (_block, branch) => branch.split('{{ else }}')[1] ?? '');
  const instructions = ['Stripe sign-in email', 'Microsoft Authenticator', 'six-digit code', '/faq#stripe-authenticator'];
  for (const instruction of instructions) {
    assert.ok(sellerCopy.includes(instruction), 'missing seller instruction ' + instruction);
    assert.ok(!buyerCopy.includes(instruction), 'buyer received seller instruction ' + instruction);
  }
});

test('invite subject is brand-attributed, with no token or test label', () => {
  assert.equal(readFileSync(new URL('soldkicks-invite.subject.txt', assets), 'utf8').trim(), 'Your SoldKicks invitation');
});

test('the login screen and FAQ explain Magic Link separately from password reset', () => {
  const login = readFileSync(new URL('../src/app/login/LoginForm.tsx', import.meta.url), 'utf8');
  const faq = readFileSync(new URL('../src/app/faq/content.tsx', import.meta.url), 'utf8');
  assert.match(login, />Email sign-in link<\/button>/);
  assert.match(login, /A Magic Link is a one-time email sign-in link\. Use it to sign in without a password, not to change your password\./);
  assert.match(login, />Forgot Password\?<\/button>/);
  assert.match(faq, /<strong>Email sign-in link<\/strong>, also called a magic link/);
});
