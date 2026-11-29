# Rust-native port inventory (Finance AI)

Owner decision: all project-owned Python is to be replaced. Rust for backend,
services, adapters, CLI and probes; TypeScript for Chromium. External executables
or inference engines are allowed only behind bounded contracts. Do not delete a
legacy adapter before equivalent behavior, failure modes, permissions, sandboxing
and deployment cutover are proven. No weakening a gate to obtain green CI.

Base: release candidate 3c91d4486491752b0c70e38cea47c65740edc0c8.
Status: implementation candidates, not production acceptance.

| Python source | Replacement / work remaining |
|---|---|
| deploy/finance-pilot/refresh-jwks.py | finance-refresh-jwks; signing-only filtering and atomic write implemented; Linux systemd cutover pending |
| scripts/knowledge_local_model.py | finance-knowledge-bridge; loopback-only, compiled-in synthetic fixtures; provider probe pending |
| scripts/wave6_evidence_inventory.py | finance-wave6-evidence; CLI wired |
| scripts/test_wave6_evidence_inventory.py | seven Rust unit regressions |
| tests/browser/organization.py | apps/web/tests/browser/organization.ts; Rust runner and CI wired; real DB/browser acceptance pending |
| deploy/profile/server.py | Port Axum profile service, exact cookie/PKCE/Origin controls and bounded avatar decode |
| scripts/finance_export_adapter.py | Port framed OOXML/PDF exporter, mapping and isolation |
| scripts/test_export_adapter_security.py | Port all adversarial export cases |
| scripts/finance_office_ingest.py | Port bounded ZIP/XML admission and isolated LibreOffice conversion |
| scripts/openapi_parameters.py | Port path-item/operation parameter rules |
| scripts/test_openapi_parameters.py | Port negative and positive parameter regressions |
| scripts/validate_http_contract.py | Port all idempotency/version/upload invariants |
| scripts/validate_spec.py | Port graph, references, requirements and schema checks |
| scripts/validate_system_gates.py | Port exact gate graph and negative regressions |
| scripts/validate_table_registry.py | Port ownership, DDL and SQLx version uniqueness checks |
| scripts/s3_provider_probe.py | Port real S3 capability and negative cases |
| scripts/verify_audit_anchor.py | Port independent Ed25519 checkpoint and NDJSON chain verification |
| scripts/test_audit_anchor.py | Port ephemeral signing, tamper and truncation tests |
| scripts/wave5_ocr_capacity.py | Port four-worker twenty-page diagnostic |
| tests/export/office_guard.py | Port Office security fixture validator |
| tests/export/probe.py | Port actual isolated export acceptance |
| tests/ocr/paddle/prepare_models.py | Port digest-pinned offline model provisioning |
| tests/ocr/paddle/probe.py | Port real Vietnamese inference, candidate comparison |
| tests/ocr/quality/quality.py | Port image quality/deskew |
| tests/ocr/quality/test_quality.py | Port quality regression |
| tests/ocr/render/renderer.py | Port bounded PDF rendering |
| tests/ocr/render/test_renderer.py | Port PDF negative/positive fixtures |

Final gate: no tracked project-owned .py files, no Python interpreter or Python
requirements for Finance runtime or qualification; all call sites migrated and
all original security/behavior assertions retained. Separate native-model
equivalence, OS-isolated Office/PDF qualification, live identity rehearsal and
release signoffs are mandatory. Keep the old sources until these checks pass.
VPS1 remains deploy-only; distribute compiled binaries in the release artifact.
