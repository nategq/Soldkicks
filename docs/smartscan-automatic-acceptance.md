# SmartScan automatic and photo acceptance

The functional benchmark is the [Amazon Seller app](https://sell.amazon.com/tools/amazon-seller-app): point at a product, or use a visible barcode if one is available. SoldKicks keeps its approved camera appearance, uses one catalog, and never creates a listing from anonymous identification.

## Regression and release boundary

At the time of this correction the live build still used a capture button for appearance recognition. It could automatically read a known barcode, not automatically compare an unmarked shoe. The prior Preview had a live loop, but its start awaited a browser playback promise and serially awaited OCR before attempting visual recognition. The revised Preview starts the automatic camera on entry, waits for a usable inline frame, and initializes local visual matching concurrently with optional code reads. The Open Camera control remains a permission or playback retry, not a shutter.

The camera and photo workflows use the same catalog and recognition logic. The anonymous entry has no photo-picker control. The signed-in photo route and listing workflow provide separate take and upload controls, analyze automatically once a file is chosen, and do not send the selected file to Google. The existing optional public Vision consent and server limitations remain intact. No customer frame becomes a permanent catalog reference through ordinary identification.

The pipeline accepts all footwear categories without requiring a barcode or applying a sneakers-only filter. Exact appearance coverage depends on approved, indexed reference images. On this pass the Sandbox had 84 approved styles, including boots, sneakers, dress, designer, casual and uncategorized/other styles; its nine primary appearance references cover seven sneaker and two boot styles. Supplemental approved views are not additional styles. Do not advertise broad dress, designer, sandal or slide appearance accuracy until supported reference angles and independent real samples pass.

## Evidence

- The original logo, homepage layout, navigation header, camera component and camera styles are protected by the existing appearance fingerprint tests.
- Simulated tests check Safari-like playback waiting/failure, cancellation, frame gating, duplicate suppression and route separation. These do not prove a physical iPhone camera.
- Local real CLIP q8 inference transformed approved photographic fixtures from the existing catalog, not customer camera data. Sandbox visual-only RPC results at the .90 threshold: Thorogood 804-4200 (.9891), Nike DD1391-101 (.9852), and no match for a synthetic non-footwear image. Positive fixtures were derived from catalog reference photographs; this is not a holdout accuracy benchmark. No feedback or embeddings were written by this test.
- Keep Stripe, production routing, production data and paid provider settings unchanged in this Preview work.

## Physical iPhone Safari checklist

1. Open the Preview's homepage without a SoldKicks account. Tap **SoldKicks SmartScan™ (Free)**, then allow the camera. There should be no capture button. If Safari requires a gesture, tap **Open Camera** once, then point and scan.
2. Point at a known supported sneaker or boot with labels and box out of view; hold it steady and well lit. Check the left live frame and the genuine reference (or a clear unavailable state) on the right. Try an unrelated object or unknown shoe: no confident fabricated match.
3. Confirm the match. Keep the same shoe in place and check that it does not immediately pop back up. Point at a second shoe or a supported barcode/size tag. Try **Not This Sneaker** and **Edit Sneaker**; the view should resume scanning. Close Camera must stop the camera indicator.
4. In a registered test account, open **Take or Upload a Photo** from the dashboard. Choose a photo and confirm automatic lookup. Check seller listing attachment and Live Studio separately; on a real broadcast, switching the scanner must not stop or replace the broadcast stream.
