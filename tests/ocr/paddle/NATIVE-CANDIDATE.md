# Native Paddle provider candidate

This branch implements a Rust synthetic-probe adapter and a narrow C++ bridge
to the official PaddleOCR v3.1.1 source at
376035da4aa679c83a713afe9ca8b53b9df90042, using the actual Paddle Inference
3.0.0 CPU SDK. The bridge reads the actual runtime version and never emits
fabricated detections. The Rust boundary checks the reviewed installed model
pins, renders the existing Vietnamese fixture, extracts the dictionary from
the verified model YAML, bounds the native process and validates its result.
The original real_paddle test is unchanged.

Candidate build: bash scripts/build_native_paddle_candidate.sh on an authorized
Linux development runner with reviewed Ubuntu image digest, Paddle SDK archive
and hash, model manifest and hash, and the three model archives. Both Latin
models must pass the existing offline test. Do not run on VPS1.

The C++ candidate modifies upstream's recognizer allowlist for the exact two
Latin models and guards CTC label dimensions. This is a compatibility
candidate, not proven parity. The SDK package, model pins, upstream source
patch and complete container supply chain require independent review. The
candidate image must be published and pinned by registry digest before
configuring FINANCE_NATIVE_PADDLE_IMAGE. Do not use a local image tag,
fake output, unreviewed hashes or skipped tests as release evidence.

Status: source only; native build, model compatibility and real inference
remain unverified. No Foundation gate or release policy has been changed.
