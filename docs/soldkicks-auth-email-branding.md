# SoldKicks Auth transactional email branding

These four hosted [Supabase Auth email templates](https://supabase.com/docs/guides/auth/auth-email-templates) use the same palette, layout, original logo, typography and support address as the existing SoldKicks marketplace paid-order receipt. They are presentation assets only; deploying the application does not install them. No database migration, Stripe change or new sending service is needed.

| Dashboard template | Asset | Unchanged authentication mechanism |
| --- | --- | --- |
| Invite user | `supabase/templates/soldkicks-invite.html` and matching subject file | Supabase-hosted `{{ .ConfirmationURL }}`, including its existing token, expiration and redirect behavior |
| Confirm signup (buyer/seller welcome and email verification) | `supabase/templates/soldkicks-confirm-signup.html` and matching subject file | First-party `/auth/email?type=signup`, using the existing token hash in the fragment |
| Magic Link | `supabase/templates/soldkicks-magic-link.html` | First-party `/auth/email?type=magiclink`, using the existing token hash in the fragment |
| Reset password | `supabase/templates/soldkicks-reset-password.html` | First-party `/auth/email?type=recovery`, using the existing token hash in the fragment |

## Safe hosted rollout

1. In the correct SoldKicks project, inspect each current template's subject and body and save that **non-secret configuration** in an approved private rollback location. Confirm the actual existing CTA placeholder and destination match the table before replacing any template. If they differ (for example, an OTP template or a provider redirect), port the styling onto that exact current body rather than replacing the login flow. Do not inspect or copy real rendered invitations or tokens.
2. Use the hosted dashboard **Authentication → Email Templates** to preview the matching HTML and install each independently verified body. Use the included subject only where indicated; retain existing subjects otherwise. Don't alter SMTP credentials, enable/disable confirmations or notifications, touch redirect allowlists, or change token validity. Change-email and reauthentication flows are not included because their deployed contracts are not established by these repository assets.
3. For a delivery check, use an authorized test identity and approved inbox only; do not resend a previously delivered invitation just to inspect its styling. Verify fallbacks (blocked images, visible text/CTA/support), readability at narrow widths and light/dark in actual iPhone, Android/Gmail and a desktop client, then verify the applicable secure action once. Existing signed links remain managed by Supabase. Do not enable click rewriting or append tracking parameters. The first-party signup, magic-link and recovery GET routes display a confirmation screen without consuming the credential.
4. Roll back any failed template independently by restoring its exact previous body and subject. Record render and inbox delivery separately; a dashboard preview is not an inbox delivery test.

Local regression: `node --test tests/soldkicks-auth-email-branding.test.mjs`.
