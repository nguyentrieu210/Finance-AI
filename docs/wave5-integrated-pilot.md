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
