import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const assets = new URL('../supabase/templates/', import.meta.url);
const source = name => readFileSync(new URL('soldkicks-' + name + '.html', assets), 'utf8');
const fragments = {
  'confirm-signup': 'signup',
  'magic-link': 'magiclink',
  'reset-password': 'recovery',
};
const inviteHref = '{{ .ConfirmationURL }}';
const urls = html => Array.from(html.matchAll(/href="([^"]+)"/g), ([, href]) => href);

for (const name of [...Object.keys(fragments), 'invite']) {
  test(name + ': paid-order design, secure CTA, and no QA or external tracking', () => {
    const html = source(name);
    const authHref = name === 'invite' ? inviteHref :
      'https://soldkicks.com/auth/email?type=' + fragments[name] + '#token_hash={{ .TokenHash }}';
    assert.deepEqual(urls(html).filter(link => /ConfirmationURL|token_hash|\.Token/.test(link)), [authHref]);
    assert.ok(urls(html).every(link => link === inviteHref ||
      link === 'mailto:support@soldkicks.com' || link.startsWith('https://soldkicks.com/')));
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

test('invite subject is brand-attributed, with no token or test label', () => {
  assert.equal(readFileSync(new URL('soldkicks-invite.subject.txt', assets), 'utf8').trim(), 'Your SoldKicks invitation');
});
