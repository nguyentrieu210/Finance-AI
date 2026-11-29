# Native Paddle input review packet — observed, not approved

Two separate GitHub-hosted inventory runs produced matching SDK archive, all three model archive and all nine model file SHA-256 hashes. The Ubuntu index and linux/amd64 image digest also match (annotation ordering differs). No SDK binaries were executed.

- [Inventory run 46249147835](https://github.com/nguyentrieu210/Finance-AI/actions/runs/46249147835), artifact 15304984759.
- [Inventory run 46249675095](https://github.com/nguyentrieu210/Finance-AI/actions/runs/46249675095), artifact 15305810925.
- [Official PaddleOCR 3.1.1 model documentation](https://www.paddleocr.ai/v3.1.1/en/version3.x/pipeline_usage/OCR.html).
- Cross-source weight SHA-256 corroboration: [PP-OCRv5_mobile_det](https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det/blob/main/inference.pdiparams), [latin_PP-OCRv5_mobile_rec](https://huggingface.co/PaddlePaddle/latin_PP-OCRv5_mobile_rec/blob/main/inference.pdiparams), [latin_PP-OCRv3_mobile_rec](https://huggingface.co/PaddlePaddle/latin_PP-OCRv3_mobile_rec/blob/main/inference.pdiparams). All three published weight hashes match the observed manifest. This verifies weights only, not every archive member or SDK signature.

Proposed configuration (do not configure until independent review is complete):

- FINANCE_PADDLE_BASE_IMAGE: `docker.io/library/ubuntu@sha256:9a04f13b3f80ef056361e30868593b1cfd2279fe19e4081cb93a90bf56819d6a` (linux/amd64).
- FINANCE_PADDLE_SDK_SHA256: `f5cdfc63fa2961c88f0d066c7bec2059d33532fe16d53f4d92a60f1779707781`.
- FINANCE_PADDLE_MODEL_MANIFEST_SHA256: `806343761519775063057a431d5c849c45c48e1ded50ed2ef86a1ba5a6242f78`.
- FINANCE_PADDLE_MODEL_MANIFEST_JSON: exact bytes of adjacent `model-pins.OBSERVED-NOT-APPROVED.json` (no trailing newline; verify SHA-256 before use).

SDK source: https://paddle-inference-lib.bj.bcebos.com/3.0.0/cxx_c/Linux/CPU/gcc8.2_avx_mkl/paddle_inference.tgz. Two inventories agree and list the expected header/library/version file. A publisher-authenticated SDK digest or independent supply-chain review has not yet been established. Review SDK contents, full model archive contents, Ubuntu provenance, pinned upstream source and build dependencies before approval.

Once authorized reviewer approves these exact inputs, a repository administrator can set the four Actions variables in Settings > Secrets and variables > Actions > Variables. Re-run only the failed native build job, ensuring the tested source SHA is current. Run both original Vietnamese inference tests, review logs and immutable image digest, and configure the independently reviewed registry image for the original Foundation tests. No release qualification, merge, or deployment is claimed by this packet.
