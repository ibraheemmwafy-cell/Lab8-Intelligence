# LAB8 Intelligence

Owner-controlled model packages for LAB8 Studio Android.

## Release v1.0

- `LAB8-Intelligence-Lite-v1.zip` — 102,890,429 bytes
  - SHA-256: `0b2319075d95d6bfc7c9d5950e05eb81290eb4cba28612f46b1fd6c85637e6c5`
  - Includes the verified YOLOX detector and CLIP vision scene model used by LAB8 Intelligence Lite.
- `LAB8-Intelligence-Pro-v1.zip` — 102,948,663 bytes
  - SHA-256: `70ecb84b6f32df84c032eb6dcdbba37044f73792ad9da1b870f33ec64b18bac4`
  - Includes the same verified base vision models plus the LAB8 Pro professional-analysis vocabulary for framing, depth of field, lens character, subject placement, motion and cinematic lighting.

The Android app downloads these versioned Release assets directly inside LAB8 Studio. It verifies the package SHA-256, extracts only expected files, verifies the individual model hashes, and then runs analysis locally. Reference images are not uploaded to this repository or to the model host.

Intelligence Pro remains license-gated by LAB8 Studio even though the public Release asset is downloadable.
