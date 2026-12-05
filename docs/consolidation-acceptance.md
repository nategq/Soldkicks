# SoldKicks consolidation acceptance

Active development is Draft #94 on `soldkicks-smartscan-autoscan`. This plan does not change production, SixthHost, a service credential, or the persistent footwear catalog. No bulk branch deletion, deployment deletion, or mirror push is authorized.

## What can be closed without deleting source

The following are **PR-only** closure candidates after explicit approval and a final head check. Do not delete their branches or Preview URLs. The user-visible behavior remains in the consolidated code; a close is not a merge or a deploy.

| Draft PR | Retained behavior and evidence |
| --- | --- |
| #48 | Authenticated Mail tray, mailbox claim, inbox/outbox, pagination and compose/reply/forward; buyer/seller access. |
| #49 | Signed Resend intake, dedupe, quota, loop and disabled-account checks; authenticated member-forwarding tests. |
| #51 | Collapsible homepage summary and canonical Mail FAQ anchor remain. |
| #52 | Username suggestion/retry, fallback for retired/claimed names, quota/UTC and retry identifiers; newer policy checks are stricter. |
| #55 | Protected setup, manifest, settings-only fetch, forwarding control, iPhone FAQ. |
| #56 | Branded transaction and shipment events, replay/lease protections, verified delivery and production-only gates. |
| #95 | Verified SKU staging, 512-dimensional vector reference capture, reference uploader and bootstrap SQL. All 30 seed SKUs survive in the bigger curated seed. |

Keep #94 open. #86's exact tip is an ancestor of #93, so use the newer #93 implementation as the consolidation input rather than importing the same inventory work twice. Keep #93, #86 and #84 until ordinary variant authoring, stock compatibility, paid test checkout, actual refund/expiry behavior, Library grouping, and environment cutover through the consolidated branch are verified. A credentialed test route on an old branch is not replaced merely because a new branch has the same source.

For each approved PR-only close, use the exact number above and known latest head. Note "superseded by Draft #94; source branch and deployment retained". Do not select any delete-branch option. To reverse, use Reopen on the same PR; approvals and enforceable checks may need to be re-run.

## Recovery must protect three different things

1. **Git source.** The source bundle was restored into a fresh, isolated bare repository. Strict Git integrity checks and an exact manifest comparison reproduced all 120 original branch heads. The proposed low-dependency branch was also removed and recovered in a disposable mirror only. Lint, TypeScript, and 231 tests passed on the verified pre-consolidation source restored from the bundle. Keep a separately controlled copy of the bundle; never mirror-push it to GitHub. Restoring one specific head from it restores source, not deployments.
2. **Vercel services.** Do not remove existing immutable production deployments, rollback artifacts, external published URLs, or branch-specific configuration. Record exact commit/tree, deployment ID, aliases, environment scope/names and who can supply secrets securely. A new deployment has its own URL and may use different environment values. Recreate it in a no-production Preview and validate it before changing any approved Preview dependency. This is not permission to change production aliasing or invoke instant rollback. Keep active integration/recovery branches while a real replacement is unverified.
3. **Supabase/data.** Keep production and Sandbox account state, listings, orders, catalog identities, photos, embeddings, feedback, migrations and auth policies intact. Git bundles never recover database state or photo object bytes. A protected backup and verified isolated restore remain separate requirements; see [Sandbox recovery gate](sandbox-recovery-checklist.md).

The only candidate presently shown by both source and configuration scans to lack a Vercel alias, deploy, open PR, branch-specific configuration, or deployment suppression entry is `codex/sold-kicks-marketplace` at `21dcdc668ceb2c0ec6695b972a07e65d96ccc56c`. It is too recent under the proposed retention period. Retain `soldkicks/mobile-photo-validation`; the active `vercel.json` explicitly disables deployment for it. Check all other candidates against the [branch inventory](clean-baseline-branch-inventory.md) and the forward comparison before approving cleanup. No deployment is currently removal-ready.

## Consolidated verification

Run all JavaScript/TypeScript suites with `npm test`, plus strict ESLint, the TypeScript check, and the optimized Vercel Preview build. Release lint uses the same complete test discovery instead of separate lists. Retain the separate SQL regression workflow and its payment, auth, stock, and webhook fixtures. Distinguish local tests, real rollback-only Sandbox checks, and actual external provider/device tests. A passing source restore does not prove the application can be deployed against an unverified data or environment restore.

**DropWatch provider history:** Historical KicksDB code remains superseded; do not swap it back in or re-enable metered browse jobs. Keep the bounded current tools, exact-source evidence and rights gates. The 45 checked first-party Release records preserve the previous feed entries without making any claims about paywalled providers or actual delivery.

The active Preview incorporates ordinary size/quantity selection and verified seller stock controls restricted to the exact Sandbox. The #84 operator page and fixed-price provider QA paths are disabled by default, and are not a release of live checkout or proof of external payments. The DropWatch evidence-binding migration is installed only in the disposable CI database in this pass; do not apply it to a deployed database as part of cleanup.
