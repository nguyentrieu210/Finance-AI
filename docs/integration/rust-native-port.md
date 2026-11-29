# Rust-native port inventory (Finance AI)

Owner requested replacement and removal of all 27 project-owned Python files.
The old sources are removed on the Draft migration branch only. No production
deployment or release certification is implied.

Base: 3c91d4486491752b0c70e38cea47c65740edc0c8.
All ports below are source candidates, pending real native qualification.

| Removed source | Native replacement |
|---|---|
| deploy/finance-pilot/refresh-jwks.py | finance-refresh-jwks |
| deploy/profile/server.py | finance-profile-server |
| scripts/finance_export_adapter.py | finance-export-adapter |
| scripts/finance_office_ingest.py | finance-office-ingest |
| scripts/knowledge_local_model.py | finance-knowledge-bridge |
| scripts/openapi_parameters.py | finance_tools::validators parameter validation |
| scripts/s3_provider_probe.py | finance-s3-provider-probe |
| scripts/test_audit_anchor.py | audit_anchor native regressions |
| scripts/test_export_adapter_security.py | office native adversarial tests |
| scripts/test_openapi_parameters.py | validators native parameter regressions |
| scripts/test_wave6_evidence_inventory.py | finance-wave6-evidence unit tests |
| scripts/validate_http_contract.py | finance-validate-http-contract |
| scripts/validate_spec.py | finance-validate-spec |
| scripts/validate_system_gates.py | finance-validate-system-gates |
| scripts/validate_table_registry.py | finance-validate-table-registry |
| scripts/verify_audit_anchor.py | finance-verify-audit-anchor |
| scripts/wave5_ocr_capacity.py | finance-ocr capacity-cargo-json |
| scripts/wave6_evidence_inventory.py | finance-wave6-evidence |
| tests/browser/organization.py | apps/web/tests/browser/organization.ts |
| tests/export/office_guard.py | office bounded OOXML checks |
| tests/export/probe.py | finance-office-probe |
| tests/ocr/paddle/prepare_models.py | finance-ocr prepare-models / verify-models |
| tests/ocr/paddle/probe.py | external native Paddle provider contract; **BLOCKED: actual engine/image not supplied** |
| tests/ocr/quality/quality.py | ocr quality and image modules |
| tests/ocr/quality/test_quality.py | finance-ocr quality-self-test and unit tests |
| tests/ocr/render/renderer.py | ocr render module / bounded Poppler |
| tests/ocr/render/test_renderer.py | finance-ocr render-self-test and unit tests |

## Qualification and release

- Native Rust tooling is in apps/tools. Browser test and independent OpenAPI
  structural validation use TypeScript/Node with lockfile-pinned dependencies.
- CI scripts replace inline Python with shell/OpenSSL and bounded Rust utilities.
  Native OCR/Office fixture binaries execute in isolated Ubuntu 24.04 containers,
  matching the GitHub runner libc. Keep the original nine mandatory technical gates.
- Both Paddle jobs retain the real accented-Vietnamese phrase, amount, geometry
  and model identity assertions. A reviewed digest-pinned native provider image,
  with actual native inference, is a prerequisite; see tests/ocr/paddle/README.md.
  Without it the jobs deliberately fail closed. No fake inference output, no
  automatic green check, no release.
- Native model manifests require independently verified hashes; an unreviewed
  download is not an approved model.
- Install binaries from checksum-verified release artifacts. The profile and
  JWKS service cutover, Office adapter paths, file permissions, sandboxing, and
  rollback must be rehearsed on authorized staging before production.
- Local Windows has Rust 1.85.1 but no MSVC linker. Build, lint, tests, real DB,
  isolated engine checks, and existing security/finance gates must pass on the
  exact Linux candidate before merge/deploy. This branch is not production-ready.

Final acceptance requires zero tracked project-owned Python files, no Python
runtime dependency in Finance or its qualification, real native Paddle inference,
and all existing evidence gates. Keep immutable prior commit/release for rollback.
