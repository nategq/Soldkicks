# Appearance pilot

The existing device-side CLIP model now has three authorized reference photos and embeddings in the dedicated SoldKicks Sandbox. We used a labeled public product photo from the owner's matching inventory as provenance, cropped the shoe (no box label or EXIF), and kept the other views out of the reference set. No production writes or customer-image training. Existing metadata, approvals, feedback, and seller scan paths remain.

The calibrated side views ranked correctly (CT8529-108: .8925, KI6822: .8826, KJ3051: .9083 versus .8565 for KI6822). Three front views were deliberately left unresolved (all below .85 against the side references). These checks describe the initial three known pairs, not accuracy for unseen pairs, poses, production, or the whole catalog. Model matches are suggestions. The lower score floor is confined to Preview with the exact dedicated Sandbox URL; close runner-up scores are rejected. Move the shoe so its side fills the center of the camera if a front view is inconclusive.

The model is preloaded when an approved indexed photo is available. This downloads model assets before the first analysis; it does not send frames. Gemini's authenticated implementation and Preview opt-in code stay intact and separate from this keyless visual path. No billing changes or live key copies.
