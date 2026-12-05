# SoldKicks approved appearance guard

The approved appearance reference is Draft #94 at `750a2b29883239dbd2d9ba2cc22dd36d22b6a258`: the original logo, blue/orange/black theme, homepage, header navigation, shared drawer styling and full-screen SmartScan camera. The immutable bytes and header section are recorded in `tests/approved-appearance.json`. Run the guard with `npm test`.

The snapshot intentionally does not pin recognition engines, storage, catalog information, admin algorithms, or server-side layout wiring. A CSS/markup mismatch is a review trigger, not a reason to copy an older layout back into the application. For an explicitly approved appearance change, check the affected desktop and mobile view and record the authorization in the PR before updating the corresponding digest. Do not use this snapshot as a substitute for testing navigation, responsive behavior, signed-in dashboards, camera permissions or authenticated payment flows.

Public Privacy, Contact, Terms, Authenticity, Buyer Protection, and Community Guidelines use the existing official support address. Inbound and forwarding configuration are unchanged. This test checks published contact routing, not mail receipt.
