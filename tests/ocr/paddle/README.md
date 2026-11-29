# Native Paddle qualification boundary

The former Python SDK probe and downloader are removed. The Rust
`finance-ocr prepare-models MANIFEST ARCHIVES DEST` verifies approved archive
and file hashes and bounded extraction; `verify-models ROOT RECOGNIZER`
recomputes the selected model digest.

The actual native inference provider must be supplied as an independently
reviewed immutable OCI image in `FINANCE_NATIVE_PADDLE_IMAGE`. The current
repository does **not** contain a native Paddle inference engine or approved
model/engine image. Do not claim inference parity until a real provider runs.

Provider contract: offline CPU, 2 threads, no network or writable root, no
tenant data; detector PP-OCRv5_mobile_det, selected Latin v5/v3 recognition
model, 1800 x 480 Vietnamese synthetic fixture, original unclip ratio 2.5,
no document rotation or unwarping, original model and configuration digest
algorithm; return only the exact `finance.ocr.synthetic.v1` envelope consumed
by `crates/ocr/tests/real_paddle.rs`. Evidence must report actual provider
version/runtime, not relabel a different engine. A change to native runtime
version requires reviewed evidence and explicit contract migration. The original
accented phrase, amount, geometry and candidate-only assertions remain mandatory.
No provider/image supplied => both Paddle jobs fail closed, no release.
