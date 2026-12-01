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

## Candidate registry and activation

Manual native build on dev verifies the configured input digests, downloads the exact SDK and model archives, checks both Latin inference variants, and only then publishes a uniquely tagged candidate in the repository owner container registry. The registry digest is pulled back and its image identity verified. A separate evidence artifact binds commit, run, image digest and input hashes. The workflow never modifies FINANCE_NATIVE_PADDLE_IMAGE or deploys an image. Owner authorization of input pins is not independent production security approval. The reviewed registry digest must still be explicitly authorized and pass Foundation on the exact candidate commit. No customer documents or production credentials enter the build.
