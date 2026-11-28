# Wave 2 — E16/E17 implementation evidence (partial)

Stacked on PR #24 at 669bd5e. This is a technical candidate, not an approved release.

| Requirement | Candidate | Remaining evidence |
|---|---|---|
| E16-R01 lifecycle | Inherited authenticated governance endpoints and maker/checker persistence | Integrated database/browser acceptance; owner policy approval |
| E16-R02 clause mappings | Inherited configured policy source/checklist/critical mappings | Full rule/form/workflow mapping acceptance |
| E16-R03 resolution | E17 read resolves effective policy count before chunk ranking | Real scoped database and API negative tests |
| E16-R04 impact | Policy editor compares two authorized configuration snapshots; scoped read-only impact classifier distinguishes open revisions, sealed snapshots, external handoff and terminal history | Actual affected-dossier inventory, re-evaluation orchestration and acceptance |
| E17-R01 ingestion | Source-bound Unicode chunk planner; inherited synthetic pgvector indexing | Approved provider, production vector schema, worker persistence and approval recheck |
| E17-R02 retrieval | Scoped effective-version count; lexical/vector ordering; bounded results | Real DB and browser integration |
| E17-R03 explanation | Citation validation and diagnostics show version, clause, source digest and empty/conflict states | Integrated acceptance and model output evaluation |
| E17-R04 proposal | Typed advisory-only proposal validation pinned to policy/version and target citation | Approved provider, authenticated application wiring and human-review flow |

Forward migration 20261128032900 repairs the inherited PL/pgSQL ambiguous resource-kind alias without modifying existing migration checksums. It is untested on this commit. No migration was applied to production.

Unit/contract tests added for comparison, retrieval decoding, chunk planning, impact classification and proposal validation. No test execution or release signoff claimed. D01, D05, D09 and D12 remain open; model egress remains disabled. G01 and Wave 1 integration are not marked DONE.
