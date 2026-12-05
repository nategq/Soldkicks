// Report only. Ref ancestry cannot prove that Vercel, an open PR, or a recovery runbook no longer needs it.
import {execFileSync} from 'node:child_process';
const git = (...args) => execFileSync('git', args, {encoding:'utf8', stdio:['ignore','pipe','pipe']}).trim();
const remote = git('remote','get-url','origin');
if (!/^(?:https:\/\/github\.com\/|git@github\.com:)nategq\/soldkicks(?:\.git)?$/i.test(remote)) {
  console.error('This report runs only in an nategq/Soldkicks checkout.');
  process.exit(2);
}
const refs = git('for-each-ref','--format=%(refname)%09%(objectname)%09%(committerdate:unix)','refs/remotes/origin');
const cutoff = Math.floor(Date.now()/1000) - 45*86400;
const head = 'refs/remotes/origin/main';
const rows = refs.split('\n').filter(Boolean).map(line => line.split('\t'));
if (!rows.some(([ref]) => ref === head)) {
  console.error('Missing the local origin/main tracking ref. Use a verified SoldKicks clone with all remote branches.');
  process.exit(2);
}
const protectedNames = /^(?:main|HEAD|soldkicks-smartscan-autoscan|soldkicks-smartscan-catalog-preview|soldkicks-category-preview)$/;
const candidates = [];
let other = 0;
for (const [ref,sha,date] of rows) {
  const name = ref.slice('refs/remotes/origin/'.length);
  if (protectedNames.test(name) || !/^\d+$/.test(date) || Number(date) > cutoff) continue;
  try {
    git('merge-base','--is-ancestor',sha,head);
    candidates.push({name,sha,ageDays:Math.floor((Date.now()/1000-Number(date))/86400),action:'review-only'});
  } catch (error) {
    if (error.status !== 1) throw error;
    other++;
  }
}
console.log(JSON.stringify({mode:'dry-run',source:'local remote-tracking refs, not refreshed',protectedNames:protectedNames.source,trackedBranches:rows.length,olderWithoutAncestryProof:other,candidates,next:'Check open PRs, dependencies, aliases, protected recovery refs, and current GitHub state before any separate cleanup decision.'},null,2));
