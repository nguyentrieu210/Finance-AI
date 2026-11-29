# Wave 5 — integrated pilot acceptance

SPEC plan uses G02/G03/G04/G05 and a DAG, not a Wave 5. This is an execution grouping stacked on PR #27 at bdbf946bfb7dfab45567d052dd0ec3a394f32ad8. It does not replace the original task graph or claim owner approval.

| Workstream | Scope | Exit evidence |
|---|---|---|
| W5.1 | Build, format, lint, generated API, TypeScript and SQL migration consistency | all checks passing on same integrated commit |
| W5.2 | E01–E24 module acceptance | all applicable module AT IDs, actual test reports, unresolved dependencies recorded |
| W5.3 | Authorization, RLS, tenant isolation, worker fences and audit | real negative tests, restored ACL and owner parity |
| W5.4 | Three-kind dossier end-to-end, finance race, waiver and immutable export | real DB/browser/object store evidence |
| W5.5 | Capacity, retry, backup and restore | measured load/recovery results; no synthetic estimates |
| W5.6 | Pilot preparation | G04 technical evidence and representative corpus, finance/security signoff before G04 |

First increment: restore retains table/function owner and ACL rather than --no-owner; inventory reads stdin correctly and compares RLS flags/policies. Mandatory Foundation steps independently collect Rust format/build/lint/test and frontend/database results without treating any failed step as success. Added real DB privilege assertions for recent runtime and worker entrypoints, forced RLS and immutable receipt grants. Added mandatory synthetic Ed25519 anchor regression. These changes are authored but not executed on the new HEAD yet. PR27 Foundation run 46183690579 was queued at inspection. PR28 is draft. No task is marked DONE or production-ready. X01/X02/X03 and G05 remain blocked by approved DO/ERP contracts, sandbox and owner evidence; no real provider, financial release or live cutover authorized.

## Capacity and browser increment

- Real disposable PostgreSQL fixture: 50 distinct requester memberships and 10,000 dossiers (200 per requester), distributed across PAYMENT, ADVANCE and SETTLEMENT.
- Authenticated in-process HTTP router probe: 50 concurrent users, 250 read samples, 50 create samples and 50 idempotent replays. Verify scoped list results and cross-owner denial; SQL checks exact persisted mutations, audit and outbox counts.
- Report nearest-rank p95 and compare with NFR-002 targets (500 ms read / 1 s mutation), without claiming staging acceptance. This excludes network/TLS and uses CI hardware and synthetic credentials.
- Browser creation covers all three kinds; metadata upload remains one synthetic case. Full three-kind lifecycle and real provider/corpus acceptance remain open.
- Capacity fixture runs after existing functional checks, so their expected counts are not polluted. Results pending same-HEAD Foundation execution.

## Rule, OCR and worker recovery increment

- Rule Engine: actual preflight compilation and evaluation of 100 synthetic rules per dossier, repeated 100 times; asserts deterministic outcomes, evidence on known outcomes, UNKNOWN on unverified or mismatched currency, and emits nearest-rank p95.
- OCR: four concurrent synthetic workloads, twenty Vietnamese pages per workload, real Tesseract CPU inference and Rust candidate extraction. Checks the expected amount, evidence block indexes, and UNKNOWN for absent tax. Measures OCR plus extraction, excluding fixture generation and compilation. Four samples are diagnostic only, not representative NFR-003 or labeled corpus signoff.
- Worker: independent test process claims a real persisted job, parent terminates it, replacement claims after expiry with fence 2 and completes. SQL verifies the expired attempt, successful attempt and exactly one inbox receipt. Existing stale lease regression also reconnects the pool and rejects stale failure reports. This covers durable queue recovery, not process-level testing of every production worker adapter.
- All new checks are wired into Foundation. Same-HEAD execution and staging evidence are pending; no full three-kind lifecycle, G04 approval or live readiness claimed.

## Financial lifecycle increment

- PAYMENT and ADVANCE: synthetic OCR/field evidence, actual source-bound budget import, independent verification, reservation/replay, denial of cancellation while held, controlled release and rebind; no claim of a successful full OCR-to-acceptance lifecycle.
- SETTLEMENT: linked previously exported fixture through actual handoff, independent accounting review, approved source ledger consumption and reversal; execution pending.
- Fixed legacy READY fixture form pin and literal SQL delimiters. Removed legacy tests expecting a fabricated payment without a source-bound accepted dossier.
- No changes to production policy, no automatic disbursement, no real finance transactions. All new financial SQL probes roll back. Same-HEAD CI and all original module acceptance IDs remain outstanding.

## Linked lifecycle and CI repair

PAYMENT and ADVANCE now have a disposable isolated company test from independently verified synthetic evidence and budget import through actual preflight worker, READY, scoped export SQL enqueue, real worker with synthetic adapter receipt, manual handoff and accounting acceptance. Missing critical confirmations must be denied. The sealed manifest and held funds must remain unchanged by acceptance. This is not a real OCR or real artifact storage end-to-end run; independent adapter/renderer checks remain required. Prior CI at e13646a0 reported six successful independent jobs and failures in Rust format/build/lint/test, PostgreSQL migration, OCR baseline, restore and aggregate gate. Fixed observed UUID-feature, hex lint and migration syntax defects; a full same-head run remains required. The near-risk migration repair is on an unmerged branch, not a production migration action.
