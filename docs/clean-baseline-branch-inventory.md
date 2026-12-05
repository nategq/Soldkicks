# SoldKicks branch, PR and deployment cleanup inventory

Read-only snapshot on 2026-12-05 for `nategq/Soldkicks`. Scope excludes SixthHost and all production writes. Counts are at inspection time, not an authorization to remove any resource. See [the baseline runbook](clean-baseline.md) for backups and data retention.

- **120 remote Git heads**, excluding the symbolic default pointer. Main: `e65114c17250395589d319b412eb004850f220f4`. Exact tip ancestry/closed PR metadata are evidence, not substitutes for a dependency check.
- **95 PR records**, the first page complete with the next page empty. **11 open**, all targeting main.
- **651 Vercel deployments**, across fully paginated project results: 492 Ready, 37 Error, 122 Canceled. **120 aliases**, all mapped to returned deployment records. **195 rollback candidates**. Main has 196 production deploy records; the staging branch has 32 historical production records, all rollback candidates. Protect both.
- Four branch-scoped config sets located by metadata, not values: `soldkicks-smartscan-autoscan` (7), `soldkicks-category-preview` (9), `soldkicks-official-auctions-sandbox-foundation` (11), and `codex/soldkicks-staging` (2). Some production metadata was withheld by the provider. No customer records or credential values are included here.
- Classifications: Aliased ref: 100; Future archive review: 2; Recovery: 6; Production: 1; Open PR: 11. Git evidence: Ancestor: 26; Unproven: 34; Merged exact head: 59; Exact tree: 1.
- Catalog data, approval history, reference photos, embeddings, and financial records are not included in branch cleanup. No resource deletion, closure, branch protection, integrations change or production deployment was executed.

## Open pull requests: keep all for now

| PR and head | Disposition |
| --- | --- |
| [#95](https://github.com/nategq/Soldkicks/pull/95) `soldkicks-smartscan-catalog-preview` | Keep. Catalog seed and reference work relevant to SmartScan. Cross-check the exact changes already absorbed by #94; close as superseded only after a successful integration comparison. |
| [#94](https://github.com/nategq/Soldkicks/pull/94) `soldkicks-smartscan-autoscan` | Keep. Active integration and recovery reference for SmartScan, Footwear Library, DropWatch, buyer dashboard/commission baseline and Sandbox gates. |
| [#93](https://github.com/nategq/Soldkicks/pull/93) `soldkicks-category-preview` | Keep. Separate category and buyer-dashboard Preview; reconcile with #94 after testing. |
| [#86](https://github.com/nategq/Soldkicks/pull/86) `soldkicks-size-inventory` | Keep. Size inventory work; reconcile with newer #93/#94 and verify decrement, variant reservation, restoration and old orders. |
| [#84](https://github.com/nategq/Soldkicks/pull/84) `soldkicks-official-auctions-sandbox-foundation` | Keep. Sandbox-only direct Stripe safeguards; compare with consolidated branch and confirm gates and webhook behavior; do not activate live. |
| [#56](https://github.com/nategq/Soldkicks/pull/56) `soldkicks-transactional-orders` | Review for supersession, keep open now. Four of six changed paths match main; compare remaining email and marketplace quota policy semantics. |
| [#55](https://github.com/nategq/Soldkicks/pull/55) `soldkicks-unified-email-setup` | Review for supersession, keep open now. Five of ten paths match main; verify actual setup on iPhone and account permissions, then compare FAQ and UI. |
| [#52](https://github.com/nategq/Soldkicks/pull/52) `soldkicks-mail-username-warning` | Review for supersession, keep open now. Three of four paths match main; verify remaining mail API auth/quota/username notice behavior. |
| [#51](https://github.com/nategq/Soldkicks/pull/51) `soldkicks-mail-faq-home-summary` | Review for supersession, keep open now. Both changed paths differ; compare the FAQ/home summary before any closure. |
| [#49](https://github.com/nategq/Soldkicks/pull/49) `soldkicks-mail-inbound` | Review for supersession, keep open now. Webhook route and test differ; verify signature checks, auth boundaries and replay resistance before closure. |
| [#48](https://github.com/nategq/Soldkicks/pull/48) `soldkicks-mail-dashboard` | Review for supersession, keep open now. All four paths differ; verify role-scoped dashboard, drawer/inbox and retained behaviors before closure. |

For the candidate mail PR closures, compare the last head to the exact verified implementation, preserve any remaining change in a reviewed PR and link the verified commit. If evidence confirms full supersession and the owner approves, close only the named PR by number, for example `gh pr close 56 --repo nategq/Soldkicks --comment "Superseded by <verified PR/commit>; source branch preserved."` **Do not pass `--delete-branch` or change the branch.** Reopening, if needed and still eligible, uses `gh pr reopen 56 --repo nategq/Soldkicks`. No PR is currently certified safe to close.

## Branch classifications and proposed commands

Production, Open PR, Recovery and Active config are protected. Aliased refs remain available pending a review of shared URLs, external dependencies and ownership; an automatic branch alias is still a working link somebody may use. Future archive review means the Git tip is contained and no Vercel link/config was observed, not that deletion is currently ready. Unproven history means patch/merge ancestry did not establish the tip as safe; user-visible behavior or squash equivalence may still need separate verification.

- `codex/sold-kicks-marketplace` @ `21dcdc668ceb2c0ec6695b972a07e65d96ccc56c`: **not due** under the proposed 45-day threshold. Conditional exact operation after that threshold, a fresh dependency check and separately approved deletion: `git push --force-with-lease=refs/heads/codex/sold-kicks-marketplace:21dcdc668ceb2c0ec6695b972a07e65d96ccc56c origin :refs/heads/codex/sold-kicks-marketplace`.
- `soldkicks/mobile-photo-validation` @ `90cd03fde62310c1c9f5c6967c998db9f628021a`: **not due** under the proposed 45-day threshold. Conditional exact operation after that threshold, a fresh dependency check and separately approved deletion: `git push --force-with-lease=refs/heads/soldkicks/mobile-photo-validation:90cd03fde62310c1c9f5c6967c998db9f628021a origin :refs/heads/soldkicks/mobile-photo-validation`.

The explicit lease above only permits the named branch deletion if its tip still matches the reviewed SHA; it does **not** authorize rewriting main or any surviving branch. Before either candidate can be deleted, verify a current owner-controlled archive with that exact ref, review workflow/cross-repo/integration consumers and external links, and recheck the exact tip. Restore individually with `git push origin <recorded-full-sha>:refs/heads/<exact-branch>` from the verified backup; Vercel branch URLs are separate resources and restoration of the Git ref alone is not assurance about URL recovery. `rollback/admin-command-center-20261130` is explicitly excluded even though it had no Vercel link in the result.

No branch met the proposed retention threshold at this snapshot. Failed or canceled Vercel builds are not approved for deletion. After 30 days, individually confirm no alias, current URL, active diagnostics or rollback role, then propose an explicit deployment-ID manifest. Vercel infrastructure deletions are **not** a dependency of Git cleanup, are not fully reversible, and need independent review and approval. No Vercel environment variables, caches, integrations, SSL settings, or production history are in the deletion proposal.

## Free main protection proposal

GitHub confirms [branch protection on public repositories on GitHub Free](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches). The repository is public; do not change visibility or buy a plan to do this. The API currently reports `main` unprotected, returns an empty visible rulesets list, and denied connector access to detailed protection. The settings must be applied by a repository administrator in the signed-in UI (not by adding new permissions or new paid services).

1. Open [SoldKicks Settings → Branches](https://github.com/nategq/Soldkicks/settings/branches). If a pre-existing rule or organization policy appears, inspect before replacing it. Create one exact `main` protection rule.
2. Require a pull request before merging; start with zero mandatory external approvals if no independent reviewer is configured so Nate cannot get locked out of work he is the sole reviewer for. Require conversation resolution and status check `lint`, expected source GitHub Actions. Keep force pushes and branch deletion disabled. Apply to administrators only after confirming the owner can still manage protection and open/merge eligible PRs. Do not enable restrictive merge queues or rules the current workflow cannot satisfy.
3. A check-run read on #94 at `7ae44e02247226d1d9c756ba0e3ae0e3d3b87152` found successful GitHub Actions checks `lint` and `regressions`, and Vercel Preview Comments. **Do not require `regressions` universally yet**: it is path-filtered, so an unrelated PR would otherwise wait on a check that never appears. Keep running it for relevant changes; promote its check to required only after an always-emitted gate is implemented and verified on both payment and docs-only Preview PRs.
4. After owner review/authorization, save and read back just the exact rule. Verify an unrelated temporary **non-merge** PR can produce the required check and the existing #94/#93 previews still build; never test the policy by pushing to main or triggering a live rollout. If the policy blocks legitimate work, change the specific requirement in Settings while retaining no-delete and no-force-push protections. If Vercel no longer receives PR events, investigate webhook permissions instead of weakening the rule blindly.

## All branch heads

“Ahead patches” counts `git cherry` patches not equivalent to main, not proven unique features; closed squash merges can legitimately have positives. Deploy and alias counts are for this one SoldKicks project. Production and recovery take precedence over an outdated branch name. All dates are Git committer dates, not expiry or last-use evidence.

| Branch | Exact tip | Date | Classification | Git evidence | Ahead patches | PRs | Vercel builds / aliases / rollback | Scoped vars |
| --- | --- | --- | --- | --- | ---: | --- | --- | ---: |
| `buyer-profile-live-payment-recovery` | `2d31389c43a7652f496e7b97afc082aa9b3e8eb7` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#19](https://github.com/nategq/Soldkicks/pull/19) | 6 / 1 / 0 | 0 |
| `codex/live-flash-bids` | `6ac94532a7ba2236e0ebacab3f3025252cca24d9` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#7](https://github.com/nategq/Soldkicks/pull/7) | 1 / 1 / 0 | 0 |
| `codex/live-seller-spotlight` | `c7bd0ea8391a335c0e4d7103eaf99b6a46f72421` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#8](https://github.com/nategq/Soldkicks/pull/8) | 1 / 1 / 0 | 0 |
| `codex/order-protection` | `052c25d0804da2c5f37c105b4aed1f8138466138` | 2026-11-30 | Aliased ref | Ancestor | 0 | — | 9 / 1 / 0 | 0 |
| `codex/seller-listing-management` | `397b751d7f104a6006bb88bbfb8f2f676e098e84` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#6](https://github.com/nategq/Soldkicks/pull/6) | 1 / 1 / 0 | 0 |
| `codex/sold-kicks-marketplace` | `21dcdc668ceb2c0ec6695b972a07e65d96ccc56c` | 2026-11-30 | Future archive review | Ancestor | 0 | [#1](https://github.com/nategq/Soldkicks/pull/1) | 0 / 0 / 0 | 0 |
| `codex/soldkicks-staging` | `b9a6e12bc88ad8e1a78d15318abebeed88a54dba` | 2026-11-30 | Recovery | Ancestor | 0 | [#2](https://github.com/nategq/Soldkicks/pull/2) | 96 / 1 / 32 | 2 |
| `codex/verified-purchase-reviews` | `f996a3b8333bd7b369b3efe05cab26588a9c256d` | 2026-11-30 | Aliased ref | Ancestor | 0 | — | 7 / 1 / 0 | 0 |
| `dot-dropwatch-approval-five` | `3d649618d68c370bfc8f7b6f7c120b83c35a152b` | 2026-12-03 | Aliased ref | Unproven | 2 | — | 2 / 1 / 0 | 0 |
| `dot/admin-moderation-directory` | `7ace8ff1cb7cf8b63cc8575f6fd69babc4c5957c` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#76](https://github.com/nategq/Soldkicks/pull/76) | 1 / 1 / 0 | 0 |
| `dot/admin-timed-moderation` | `dc198d8bc1103f97205557804cf10b96ba61cb5d` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#77](https://github.com/nategq/Soldkicks/pull/77) | 1 / 1 / 0 | 0 |
| `dot/auth-email-links-payout-20261204` | `d9ecb4510830b31759f902e7998954ca608aa62e` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#58](https://github.com/nategq/Soldkicks/pull/58) | 1 / 1 / 0 | 0 |
| `dot/auth-entry-ui-20261204` | `dd03ac0ce8d4c37ba6336f73b2c756af9d1a75cd` | 2026-12-04 | Aliased ref | Unproven | 2 | — | 2 / 1 / 0 | 0 |
| `dot/clean-public-browsing` | `a15e2eec0eaa7ece847a20d1c701f239de3d7d9c` | 2026-12-04 | Aliased ref | Merged exact head | 4 | [#71](https://github.com/nategq/Soldkicks/pull/71) | 4 / 1 / 0 | 0 |
| `dot/connect-preview-safeguards` | `409ea3850782e862c056052f03e634c2b7c291b4` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#74](https://github.com/nategq/Soldkicks/pull/74) | 1 / 1 / 0 | 0 |
| `dot/dropship-launch-prep-20261204` | `8035fb71dae4f9b03f53671b1e0cda29f8670ae4` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#59](https://github.com/nategq/Soldkicks/pull/59) | 1 / 1 / 0 | 0 |
| `dot/dropship-listing-order-ui-20261204` | `1a485d115cd169e72f3d8755a102e599ff8b3a97` | 2026-12-04 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dot/dropwatch-retail-links` | `45c03f409a6162770595e2f3d00aa8cbfad98b62` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dot/final-browsing-qa` | `c6e53b7a6527339187338a948f5384fd2bb69e6d` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#72](https://github.com/nategq/Soldkicks/pull/72) | 1 / 1 / 0 | 0 |
| `dot/launch-guides-20261204` | `565644486b3a813ef6691b1e728c0c099ce44df6` | 2026-12-04 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dot/seller-bid-settings-drops` | `88f15039c0217d0f5c07ff7ce95b8724c044d577` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#75](https://github.com/nategq/Soldkicks/pull/75) | 1 / 1 / 0 | 0 |
| `dot/soldkicks-admin-dashboard-tabs` | `017ee69fae973cc9b2ef9ee764e19cc07ae3d77e` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dot/storefront-bids-preview` | `ad365cb567ba49321dedeaf0ab1fc50ab0d8302b` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#73](https://github.com/nategq/Soldkicks/pull/73) | 1 / 1 / 0 | 0 |
| `dot/stripe-cutover-staging` | `786ace15ff1ac1aa85254abc94593e782521c5cf` | 2026-12-04 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dot/stripe-live-credentials` | `ec7c88acacf3628233f8d4295bb74312ef8b73a9` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#60](https://github.com/nategq/Soldkicks/pull/60) | 1 / 1 / 0 | 0 |
| `dropship-supplier-hub` | `92ea82df2de319e313a763fe2e84a38b315fa1f9` | 2026-12-04 | Aliased ref | Merged exact head | 2 | [#70](https://github.com/nategq/Soldkicks/pull/70) | 2 / 1 / 0 | 0 |
| `dropwatch-brand-calendar` | `b33aaf911ef7fdb3bd0897aa82ae21490cc17cdf` | 2026-12-03 | Aliased ref | Merged exact head | 6 | [#30](https://github.com/nategq/Soldkicks/pull/30) | 6 / 1 / 0 | 0 |
| `dropwatch-calendar-catalog` | `e9d0d65f5d6c1cffdca6ac51f06600fafd35d219` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-calendar-ui` | `9380ce5d962a19287bc363a90836010c417520c3` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-compact-grid` | `d37162281d7e32f854015c08b2fc3c397f9e57b9` | 2026-12-03 | Aliased ref | Merged exact head | 6 | [#26](https://github.com/nategq/Soldkicks/pull/26) | 6 / 1 / 0 | 0 |
| `dropwatch-current-month-homepage-slots` | `42250e1271f4debd860fd26bbd7804a33cf30a59` | 2026-12-03 | Aliased ref | Merged exact head | 3 | [#39](https://github.com/nategq/Soldkicks/pull/39) | 3 / 1 / 0 | 0 |
| `dropwatch-dashboard-photo-approvals` | `835b110bdb62bb546ef9a9e8b3dd46b08a5d1bff` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#38](https://github.com/nategq/Soldkicks/pull/38) | 1 / 1 / 0 | 0 |
| `dropwatch-email-follow-form` | `12dbe8217e51711a7539cf1665231e7d504664d3` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-exact-backfill-admin-review` | `c5cc4d2e81970f59331de899f929e7c258401a72` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#36](https://github.com/nategq/Soldkicks/pull/36) | 1 / 1 / 0 | 0 |
| `dropwatch-jordan-first-exact-photos` | `f60ef8527294882a5b215d7e7f7befb0d4867e96` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#35](https://github.com/nategq/Soldkicks/pull/35) | 1 / 1 / 0 | 0 |
| `dropwatch-kicksdb-client` | `6f4b2f3ee211d6857f28b25f0f341a222685c2e7` | 2026-12-03 | Aliased ref | Unproven | 4 | — | 1 / 1 / 0 | 0 |
| `dropwatch-marketplace-detail` | `d11486b6ae091e7419e00e4cffd68d2e110bd9ac` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-marketplace-email-reminders` | `3af46b6f688ede2036650cbe6b7644718ba4c1ec` | 2026-12-03 | Aliased ref | Merged exact head | 2 | [#41](https://github.com/nategq/Soldkicks/pull/41) | 2 / 1 / 0 | 0 |
| `dropwatch-monthly-homepage` | `79ce03e20b8758d3beb6cae7c74b200af509ed98` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-new-balance-letter-sku` | `568c6594fce54327fc66fb3f80335d2f4a9c0d2c` | 2026-12-03 | Aliased ref | Merged exact head | 2 | [#37](https://github.com/nategq/Soldkicks/pull/37) | 2 / 1 / 0 | 0 |
| `dropwatch-photo-showcase-month-stepper` | `efb8e12e54e46d9253209d73eb773f111c12498f` | 2026-12-03 | Aliased ref | Merged exact head | 2 | [#40](https://github.com/nategq/Soldkicks/pull/40) | 2 / 1 / 0 | 0 |
| `dropwatch-pin-live-homepage-sections` | `eddb5bb4c3023906e57c37186dd94781e5eb1a7b` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-pinto-adapter` | `137198675121cb393910b5ff931683d1b96ea71e` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-promote-complete-stockx` | `26ca5c41d37e35b336791bbf8248db9371fbd0fc` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#34](https://github.com/nategq/Soldkicks/pull/34) | 1 / 1 / 0 | 0 |
| `dropwatch-rapidapi-adapter` | `a9443d3b5e9b73f8d01de3cbfbcd93396f61149b` | 2026-12-03 | Aliased ref | Unproven | 6 | — | 1 / 1 / 0 | 0 |
| `dropwatch-rss-model-colorway` | `a8068478f5aebad5b4d01f348fed8ed47c186cf3` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-rss-photo-discovery` | `55fc07f51738f81702afcfe2366e9b499a109f7f` | 2026-12-03 | Aliased ref | Unproven | 2 | — | 2 / 1 / 0 | 0 |
| `dropwatch-six-column-brand-grid` | `1fafca536766fcea59b352ba5e33c692e7cc5371` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#32](https://github.com/nategq/Soldkicks/pull/32) | 1 / 1 / 0 | 0 |
| `dropwatch-social-and-follow` | `6ffdedf9d328ef455e56c6ad38bd799f6502f487` | 2026-12-03 | Aliased ref | Merged exact head | 28 | [#27](https://github.com/nategq/Soldkicks/pull/27) | 28 / 1 / 0 | 0 |
| `dropwatch-stockx-admin-photo-review` | `1a1a8cfe3244ba74a1a757518d0eae6f898eeaba` | 2026-12-03 | Aliased ref | Unproven | 1 | — | 1 / 1 / 0 | 0 |
| `dropwatch-stockx-enrichment` | `b3c1524b9ac3fdedcf72fbdb3b425ffed8b79c7d` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#31](https://github.com/nategq/Soldkicks/pull/31) | 1 / 1 / 0 | 0 |
| `dropwatch-stockx-provider-identity` | `ab5f235534bef3ba49cad1b79ef4ec27f9cc5c49` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#33](https://github.com/nategq/Soldkicks/pull/33) | 1 / 1 / 0 | 0 |
| `fix-legacy-sneakers-redirect` | `6aa8fa223d7ca404dd5961eabfba790e587d50e3` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#12](https://github.com/nategq/Soldkicks/pull/12) | 1 / 1 / 0 | 0 |
| `fix-studio-photo-library` | `88ea2b6e406f21bb2b82ff1807bff99481e1db9d` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#11](https://github.com/nategq/Soldkicks/pull/11) | 2 / 1 / 0 | 0 |
| `floating-live-camera` | `d9775bd6d442c0fad3f54f6af11d041dab02e572` | 2026-12-01 | Aliased ref | Unproven | 5 | [#9](https://github.com/nategq/Soldkicks/pull/9) | 12 / 1 / 0 | 0 |
| `harden-official-live-preflight` | `77bea312e89fcaacfebdb135700172f22cdb50d9` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#68](https://github.com/nategq/Soldkicks/pull/68) | 1 / 1 / 0 | 0 |
| `hide-admin-from-customer-login` | `533cd1f9fb64dc5e69227af4b15b99d061cd0867` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#23](https://github.com/nategq/Soldkicks/pull/23) | 1 / 1 / 0 | 0 |
| `home-screen-web-app` | `bc70b29bd74aed6844c702e5836cad7a59bba68e` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#66](https://github.com/nategq/Soldkicks/pull/66) | 1 / 1 / 0 | 0 |
| `homepage-how-it-works-copy` | `46ed800732c21f60e58fc559c1b9eb8bd89ed032` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#17](https://github.com/nategq/Soldkicks/pull/17) | 3 / 1 / 0 | 0 |
| `knicks-inner-dashboard-drawers` | `d14ccd3b447650280ef8c3a7571ba388ac0aac7b` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#20](https://github.com/nategq/Soldkicks/pull/20) | 2 / 1 / 0 | 0 |
| `launch-polish` | `34d66f8b16e00c41d2670912fabd9f6c694a967f` | 2026-12-01 | Aliased ref | Unproven | 8 | [#14](https://github.com/nategq/Soldkicks/pull/14) | 16 / 1 / 0 | 0 |
| `live-bid-card-requirement` | `3cd67e4036932d4bfc52901c130af983fd9b415d` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#18](https://github.com/nategq/Soldkicks/pull/18) | 1 / 1 / 0 | 0 |
| `main` | `e65114c17250395589d319b412eb004850f220f4` | 2026-12-04 | Production | Ancestor | 0 | — | 197 / 4 / 163 | 0 |
| `mobile-info-navigation` | `d1801ddb9f454d2c81925a2c7246197542460f3d` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#65](https://github.com/nategq/Soldkicks/pull/65) | 1 / 1 / 0 | 0 |
| `official-drops-seller-feed` | `ebb3523ac5a5da3bb7cfd8816bd83dcb23eba5e7` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#16](https://github.com/nategq/Soldkicks/pull/16) | 11 / 1 / 0 | 0 |
| `official-only-live-checkout` | `5933bcf517476c414d3ae00bff59ae9204747684` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#67](https://github.com/nategq/Soldkicks/pull/67) | 1 / 1 / 0 | 0 |
| `release/live-auction-hold-release` | `57b32e7065963a772648f7e8c4a2867b2fd8f830` | 2026-12-04 | Recovery | Merged exact head | 0 | [#64](https://github.com/nategq/Soldkicks/pull/64) | 1 / 1 / 0 | 0 |
| `release/soldkicks-live-preflight` | `ed05be6affdb37ed9ed5bc8865c1f325634ac198` | 2026-12-04 | Recovery | Merged exact head | 2 | [#62](https://github.com/nategq/Soldkicks/pull/62) | 2 / 1 / 0 | 0 |
| `release/soldkicks-restricted-stripe-key` | `5364b8c3690447cf4f9bd86a49ff3fe91bad54bc` | 2026-12-04 | Recovery | Merged exact head | 2 | [#61](https://github.com/nategq/Soldkicks/pull/61) | 2 / 1 / 0 | 0 |
| `release/soldkicks-winner-autopay` | `3d7556623eaeae522dba0e4a2e7afebbfaa66015` | 2026-12-04 | Recovery | Merged exact head | 5 | [#63](https://github.com/nategq/Soldkicks/pull/63) | 5 / 1 / 0 | 0 |
| `resend-transactional-email` | `18252b3e6f04229381b7e025a2ef91a8817278da` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#15](https://github.com/nategq/Soldkicks/pull/15) | 4 / 1 / 0 | 0 |
| `rollback/admin-command-center-20261130` | `b3d0fc7c6f119e62c4cc35a805664cf869a5d779` | 2026-11-30 | Recovery | Ancestor | 0 | — | 0 / 0 / 0 | 0 |
| `seller-onboarding-ready-email` | `f44c4b271b07493869c10cc10b96d7a59543ccbd` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#43](https://github.com/nategq/Soldkicks/pull/43) | 1 / 1 / 0 | 0 |
| `seller-studio-post-sneakers` | `9bf286bb97c2135e52a1d111108f5ca210675843` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#5](https://github.com/nategq/Soldkicks/pull/5) | 1 / 1 / 0 | 0 |
| `seo-marketplace-identity` | `1f4e4947422e51a50916322e01c1424b14a879f0` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#4](https://github.com/nategq/Soldkicks/pull/4) | 14 / 1 / 0 | 0 |
| `smartscan` | `065de437b1111e2d6c05c08acad87b2102e8fdb3` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#10](https://github.com/nategq/Soldkicks/pull/10) | 1 / 1 / 0 | 0 |
| `soldkicks-17track-preview` | `72f860cb45ba25cb630eb66e9ce09890f2b13651` | 2026-12-04 | Aliased ref | Merged exact head | 2 | [#79](https://github.com/nategq/Soldkicks/pull/79) | 3 / 1 / 0 | 0 |
| `soldkicks-admin-tabs-25-5` | `b598cdbac7d5430173423b0bbe6a772815763306` | 2026-12-03 | Aliased ref | Merged exact head | 3 | [#42](https://github.com/nategq/Soldkicks/pull/42) | 3 / 1 / 0 | 0 |
| `soldkicks-branded-account-emails` | `40e09c30325a9660e3774555b12897ff4ff1a2cf` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#47](https://github.com/nategq/Soldkicks/pull/47) | 1 / 1 / 0 | 0 |
| `soldkicks-category-preview` | `78b73873fcbcd7d044c47aab1c7775e17c613e42` | 2026-12-05 | Open PR | Unproven | 7 | [#93](https://github.com/nategq/Soldkicks/pull/93) | 5 / 1 / 0 | 9 |
| `soldkicks-compact-footwear-sizing` | `ea5952f197b0c62a4ff9f226fc72a2b982e43e99` | 2026-12-04 | Aliased ref | Merged exact head | 2 | [#89](https://github.com/nategq/Soldkicks/pull/89) | 2 / 1 / 0 | 0 |
| `soldkicks-direct-checkout-fees` | `63976d408f7c96378f41099f31450792ea2db3d5` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#82](https://github.com/nategq/Soldkicks/pull/82) | 1 / 1 / 0 | 0 |
| `soldkicks-dropwatch` | `af32418216d532c0e26fff22cebcc7f4e2e802e9` | 2026-12-03 | Aliased ref | Merged exact head | 39 | [#25](https://github.com/nategq/Soldkicks/pull/25) | 39 / 1 / 0 | 0 |
| `soldkicks-dropwatch-one-card` | `dad0b06035199c457734b921fc50acf09a6c42fc` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#88](https://github.com/nategq/Soldkicks/pull/88) | 1 / 1 / 0 | 0 |
| `soldkicks-email-shortcuts` | `f6d7123da225b89c07b5da296bf352ab2623a0f3` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#24](https://github.com/nategq/Soldkicks/pull/24) | 1 / 1 / 0 | 0 |
| `soldkicks-feedback-forwarding` | `37599471046de1cfcecbcc407590ed648e97fea0` | 2026-12-03 | Aliased ref | Merged exact head | 2 | [#46](https://github.com/nategq/Soldkicks/pull/46) | 2 / 1 / 0 | 0 |
| `soldkicks-free-smartscan` | `533a35f4c2385ecb6648bcaa9bd4457148fcd607` | 2026-12-04 | Aliased ref | Merged exact head | 2 | [#80](https://github.com/nategq/Soldkicks/pull/80) | 2 / 1 / 0 | 0 |
| `soldkicks-fullscreen-smartscan-camera` | `c3344d867bb91f0a7d6b1a6a43608c7e759c4d3a` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#83](https://github.com/nategq/Soldkicks/pull/83) | 1 / 1 / 0 | 0 |
| `soldkicks-home-is-root` | `0b5f1e8893b8128b878cdb83cb8eb076431a669e` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#90](https://github.com/nategq/Soldkicks/pull/90) | 1 / 1 / 0 | 0 |
| `soldkicks-lookup-only-size-review` | `89632a9ed75814778c92b1ad5bcc280c758edc85` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#81](https://github.com/nategq/Soldkicks/pull/81) | 1 / 1 / 0 | 0 |
| `soldkicks-mail-api` | `b24484008f26aa40050f89d2a78b1d9429ce97a6` | 2026-12-03 | Aliased ref | Merged exact head | 2 | [#50](https://github.com/nategq/Soldkicks/pull/50) | 1 / 1 / 0 | 0 |
| `soldkicks-mail-dashboard` | `6dad847f9a953f9b282edd9301a7dd3940affbf7` | 2026-12-03 | Open PR | Unproven | 2 | [#48](https://github.com/nategq/Soldkicks/pull/48) | 2 / 1 / 0 | 0 |
| `soldkicks-mail-discovery-notices` | `ead6361bfc7175cb8d96ca396e97c6f49c16b002` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#53](https://github.com/nategq/Soldkicks/pull/53) | 1 / 1 / 0 | 0 |
| `soldkicks-mail-faq-home-summary` | `920ebf5aec37888cc56dfe6e74eab0d5bb7381cf` | 2026-12-03 | Open PR | Unproven | 4 | [#51](https://github.com/nategq/Soldkicks/pull/51) | 4 / 1 / 0 | 0 |
| `soldkicks-mail-header-shortcuts` | `fa871ea69d3c05cedd6f29ff888e57f13900b459` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#54](https://github.com/nategq/Soldkicks/pull/54) | 1 / 1 / 0 | 0 |
| `soldkicks-mail-inbound` | `3da38bc79e948dee552bfdd754911f380021168e` | 2026-12-03 | Open PR | Unproven | 6 | [#49](https://github.com/nategq/Soldkicks/pull/49) | 6 / 1 / 0 | 0 |
| `soldkicks-mail-schema` | `126e6f4d0d8e9b26519c7952f9063e28ce218b61` | 2026-12-03 | Aliased ref | Unproven | 3 | — | 3 / 1 / 0 | 0 |
| `soldkicks-mail-username-warning` | `0c8823ca0c48378808cbe0b6124a8b21e9b78c1e` | 2026-12-03 | Open PR | Unproven | 2 | [#52](https://github.com/nategq/Soldkicks/pull/52) | 2 / 1 / 0 | 0 |
| `soldkicks-marketplace-event-hooks` | `8ad5c8f7017f3e9500aef7eb0aa3e11eeb0ccc66` | 2026-12-04 | Aliased ref | Unproven | 2 | — | 2 / 1 / 0 | 0 |
| `soldkicks-minimal-help-policies` | `afc97e93c6cd787a7d474dba575084de8b97b30a` | 2026-12-03 | Aliased ref | Merged exact head | 4 | [#45](https://github.com/nategq/Soldkicks/pull/45) | 4 / 1 / 0 | 0 |
| `soldkicks-news-clean-links` | `94634126d5054095d613dfc640c2526739cafe72` | 2026-12-03 | Aliased ref | Merged exact head | 0 | [#29](https://github.com/nategq/Soldkicks/pull/29) | 1 / 1 / 0 | 0 |
| `soldkicks-official-auctions-sandbox-foundation` | `bff9f10bbb4da874ee29838ad9200f831df5731c` | 2026-12-05 | Open PR | Unproven | 12 | [#84](https://github.com/nategq/Soldkicks/pull/84) | 13 / 1 / 0 | 11 |
| `soldkicks-official-quote-estimator` | `a6c119ff92e9ce74a947e30f4f5e0dc2559a0425` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#87](https://github.com/nategq/Soldkicks/pull/87) | 1 / 1 / 0 | 0 |
| `soldkicks-password-recovery` | `2656b2cfe41f2e44fb77d478f3de8614651b38a9` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#21](https://github.com/nategq/Soldkicks/pull/21) | 2 / 1 / 0 | 0 |
| `soldkicks-recovery-delivery` | `1555afb33a0c69f85b13f4d12c1352632af11acc` | 2026-12-03 | Aliased ref | Merged exact head | 5 | [#28](https://github.com/nategq/Soldkicks/pull/28) | 5 / 1 / 0 | 0 |
| `soldkicks-seller-buyer-homepages` | `86d818d6031ef136f8f214717d0dacc4c63fd9d8` | 2026-12-04 | Aliased ref | Exact tree | 0 | [#92](https://github.com/nategq/Soldkicks/pull/92) | 1 / 1 / 0 | 0 |
| `soldkicks-seller-catalog-navigation` | `deb97f62ccca454b13b5496aafa35c5796c72a0c` | 2026-12-04 | Aliased ref | Merged exact head | 2 | [#91](https://github.com/nategq/Soldkicks/pull/91) | 2 / 1 / 0 | 0 |
| `soldkicks-signup-email-intent` | `efb64d7ccf26bb095047d79e33351fb8e784d96a` | 2026-12-03 | Aliased ref | Merged exact head | 3 | [#44](https://github.com/nategq/Soldkicks/pull/44) | 3 / 1 / 0 | 0 |
| `soldkicks-size-inventory` | `273228ab2affe049dc0db7ad331547d88d9702df` | 2026-12-04 | Open PR | Unproven | 2 | [#86](https://github.com/nategq/Soldkicks/pull/86) | 6 / 1 / 0 | 0 |
| `soldkicks-smartscan-autoscan` | `7ae44e02247226d1d9c756ba0e3ae0e3d3b87152` | 2026-12-05 | Open PR | Unproven | 17 | [#94](https://github.com/nategq/Soldkicks/pull/94) | 17 / 1 / 0 | 7 |
| `soldkicks-smartscan-catalog-preview` | `0e18212c4fd8b766b67b708cd79944cc5ca15433` | 2026-12-04 | Open PR | Unproven | 1 | [#95](https://github.com/nategq/Soldkicks/pull/95) | 1 / 1 / 0 | 0 |
| `soldkicks-support-access-alerts` | `bfd99ebb74d5defe63263124c63d4bb55c5417b6` | 2026-12-03 | Aliased ref | Ancestor | 0 | [#22](https://github.com/nategq/Soldkicks/pull/22) | 4 / 1 / 0 | 0 |
| `soldkicks-top-seller-preview` | `18b76835732055b11eb15ec5413de42cb89520fe` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#85](https://github.com/nategq/Soldkicks/pull/85) | 1 / 1 / 0 | 0 |
| `soldkicks-transactional-orders` | `f78256468b7fb183052a19e52f6a33e07319bf2d` | 2026-12-04 | Open PR | Unproven | 2 | [#56](https://github.com/nategq/Soldkicks/pull/56) | 2 / 1 / 0 | 0 |
| `soldkicks-unified-email-setup` | `06dabb38c866855fc7a9f878b2acff0addcdff1d` | 2026-12-04 | Open PR | Unproven | 2 | [#55](https://github.com/nategq/Soldkicks/pull/55) | 2 / 1 / 0 | 0 |
| `soldkicks-unified-email-system` | `692d5affd11be31069ef07b60d8b62f0aff6572b` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#57](https://github.com/nategq/Soldkicks/pull/57) | 1 / 1 / 0 | 0 |
| `soldkicks-us-seller-pilot-guard` | `14b996c56990b5cea884c9d3979336473b2830d0` | 2026-12-04 | Aliased ref | Merged exact head | 2 | [#78](https://github.com/nategq/Soldkicks/pull/78) | 2 / 1 / 0 | 0 |
| `soldkicks/mobile-photo-validation` | `90cd03fde62310c1c9f5c6967c998db9f628021a` | 2026-11-30 | Future archive review | Ancestor | 0 | [#3](https://github.com/nategq/Soldkicks/pull/3) | 0 / 0 / 0 | 0 |
| `soldkicks/order-fulfillment` | `b1051f0d177fa5f05f22fe6aad1b101046c56655` | 2026-12-01 | Aliased ref | Ancestor | 0 | [#13](https://github.com/nategq/Soldkicks/pull/13) | 2 / 1 / 0 | 0 |
| `stripe-official-card-method-fix` | `0682b9def64376a494a655e6c40f0277ba26bea9` | 2026-12-04 | Aliased ref | Merged exact head | 0 | [#69](https://github.com/nategq/Soldkicks/pull/69) | 1 / 1 / 0 | 0 |

After the consolidated release is actually verified, take a fresh signed or protected baseline reference and repeat the source-only bundle restore procedure in the runbook. Retain an owner-controlled, encrypted recovery copy before any destructive cleanup. Software state is distinct from Supabase catalog/recognition data and approved photographs; never export them to this public repository.
