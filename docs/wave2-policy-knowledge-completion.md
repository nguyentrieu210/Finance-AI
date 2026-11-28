# Wave 2 — E16/E17 implementation and acceptance status

Stacked on PR #24 at 669bd5e. Technical candidate, not production signoff.

| Requirement | Implementation | Outstanding |
|---|---|---|
| E16-R01 lifecycle | Inherited authenticated maker/checker governance and version guards | Integrated acceptance, actual policy signoff |
| E16-R02 clause mapping | Inherited source, checklist, critical field and draft binding gates | Full real rule/form/workflow mapping acceptance |
| E16-R03 resolution | Independent effective-policy cardinality before retrieval; no result on ambiguity | Real API/browser integration |
| E16-R04 impact | Read-only structural diff, scoped current-revision inventory, durable event-driven recheck work items and UI | Actual re-evaluation orchestration through authorized current-revision preflight; sealed/handoff states must reconcile, never automatically change balances |
| E17-R01 ingestion | Fenced policy-publication worker, immutable exact-source lexical chunks and local 256-dimensional lexical vectors | Approved semantic provider, corpus benchmark, approved production indexing and backfill |
| E17-R02 retrieval | Policy-scoped exact/FTS/local vector ranking; existing synthetic pgvector diagnostic | Real scoped DB/API/browser acceptance; semantic model integration |
| E17-R03 explanation | Version/source digest/page provenance and empty/conflict states | Model output benchmark and integration acceptance |
| E17-R04 proposal | Strict advisory validator; persisted source-bound drafts with exact replay, separate finance-approver review, audit/outbox, UI | AI generation through approved provider; review acceptance testing; accepted proposal only authorizes drafting, not publication |

Forward migrations 20261128032900–20261128033400 preserve prior checksums. The worker processes publication, retirement and revocation through scoped fenced jobs; a recheck work notice is not proof a check ran. A late event observes current policy state. Local lexical features are deterministic, not a semantic embedding model. Proposal source quote is revalidated in the database; accepted proposals do not mutate policy, rule or dossier state.

Regression tests: Rust domain tests, policy comparison frontend tests, PostgreSQL impact/proposal/worker fixtures wired into Foundation. Tests are written, not asserted as executed. D01, D05, D09 and D12 remain open; external model egress disabled. No CI PASS, merge, production migration, or deployment claimed. G01 and Wave 1 integration are not marked DONE.
