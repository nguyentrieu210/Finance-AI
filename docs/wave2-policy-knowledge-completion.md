# Wave 2 — E16/E17 implementation and acceptance status

Stacked on PR #24 at 669bd5e. Technical candidate, not production signoff.

| Requirement | Implementation | Outstanding |
|---|---|---|
| E16-R01 lifecycle | Inherited authenticated maker/checker governance and version guards | Integrated acceptance, actual policy signoff |
| E16-R02 clause mapping | Inherited source, checklist, critical field and draft binding gates | Full real rule/form/workflow mapping acceptance |
| E16-R03 resolution | Independent effective-policy cardinality before retrieval; no result on ambiguity | Real API/browser integration |
| E16-R04 impact | Read-only structural diff, scoped current-revision inventory, durable event-driven recheck work items and UI; automatic bounded structural reassessment of current effective policy and mandatory clean documents with immutable version-pinned evidence; owner-triggered current-revision preflight through existing authenticated API, idempotency and job tracking | Unattended full preflight and state changes require explicit D05 authority; automatic structural reassessment is read-only; sealed/handoff states must reconcile, never automatically change balances |
| E17-R01 ingestion | Fenced policy-publication worker, immutable exact-source lexical chunks, bounded published-source backfill and local 256-dimensional lexical vectors | Local Ollama bridge and semantic-vector capability probe on fixed synthetic inputs; approved real-data provider, corpus benchmark, production indexing and backfill remain outstanding |
| E17-R02 retrieval | Policy-scoped exact/FTS/local vector ranking with approximate vector-only candidates, explicit match provenance and stable ordering; existing synthetic pgvector diagnostic | Real scoped DB/API/browser acceptance; semantic corpus retrieval still gated by D09 |
| E17-R03 explanation | Version/source digest/page provenance and empty/conflict states | Model output benchmark and integration acceptance |
| E17-R04 proposal | Strict advisory validator; persisted source-bound drafts with exact replay, separate finance-approver review, audit/outbox, UI | Synthetic-only local model generation and provenance validation implemented; approved real-policy AI generation and review acceptance testing outstanding; accepted proposal only authorizes drafting, not publication |

Forward migrations 20261128032900–20261128034500 preserve prior checksums. The worker processes publication, retirement and revocation through scoped fenced jobs; a recheck work notice is not proof a check ran. A late event observes current policy state. Local lexical features are deterministic, not a semantic embedding model. Proposal source quote is revalidated in the database; accepted proposals do not mutate policy, rule or dossier state.

Regression tests: Rust domain tests, policy comparison frontend tests, PostgreSQL impact/proposal/worker fixtures wired into Foundation. Tests are written, not asserted as executed. D01, D05, D09 and D12 remain open; external model egress disabled. No CI PASS, merge, production migration, or deployment claimed. G01 and Wave 1 integration are not marked DONE.

## Model sandbox

`finance-knowledge-bridge` (prebuilt Rust binary) is an opt-in loopback bridge to an already provisioned Ollama instance. Configure `FINANCE_KNOWLEDGE_SYNTHETIC_ENABLED=1`, `FINANCE_KNOWLEDGE_SYNTHETIC_MODEL`, `FINANCE_KNOWLEDGE_SYNTHETIC_EMBED_MODEL`, and set API `FINANCE_KNOWLEDGE_SYNTHETIC_ENDPOINT=http://127.0.0.1:8769/v1/policy-proposal`. Optional ports: `FINANCE_KNOWLEDGE_BRIDGE_PORT` and `FINANCE_LOCAL_OLLAMA_PORT`. The bridge accepts only compiled-in fixtures; real policy text, arbitrary prompts, tenant data and tools are rejected. Nothing is downloaded or enabled by default. Model capability UI is separate from persisted proposals. CI and provider probes have not been executed.

Automatic reassessment records a historical structural outcome, never a full rule evaluation or approval. Threshold 0.35 for local cosine distance is a provisional technical default, not a calibrated semantic relevance benchmark. D05 and D09 remain open.

## Automatic rule preview and gated semantic index

Worker now loads verified fields and financial material for a recorded open revision, runs the shared E15 Rust DSL evaluator, and persists immutable preview outcomes with source-evidence checks and a material digest. The owner can view results, but no check_run, workflow transition, approval, or financial mutation is created. Full authoritative preflight still requires the existing authorized command. A matching revision is not proof of current financial facts.

Semantic retrieval now supports precomputed 16–4096-dimensional vectors with a scoped model approval, expiry, exact source hash, immutable replay, and a separate authenticated POST diagnostic. No model approval is seeded; no real corpus vectors are imported or external provider activated. D09 owner approval, actual provider integration and real corpus benchmarking remain necessary. No full CI, migration replay, compilation, or live deployment has been performed in this iteration.

## Provider-neutral RAG lifecycle

Implemented bounded pending-corpus projection and atomic offline batch import, authenticated semantic context retrieval, model-neutral advisory response validation, explicit human draft submission with every citation re-resolved in the database, immutable provenance, independent review with current model/policy authorization, and reviewer citation inspection. No production model authorization or actual provider identity is inferred from the embedding-model digest. The provider-neutral endpoint does not invoke a model or transmit data externally. D09 remains open; real generation and provider deployment are not yet authorized or accepted. CI not run.

## Offline embedding operations and governance UI

The Rust worker has explicit `--semantic-pending` (bounded approved source packet, stdout) and `--semantic-import` (JSON batch on stdin, immutable receipts on stdout) modes. Both require `FINANCE_KNOWLEDGE_OFFLINE_IO=1`, `FINANCE_KNOWLEDGE_EMBED_MODEL_SHA256`, and the existing restricted worker database URL/tenant/company settings. A current scoped model approval is required in PostgreSQL. Operators must keep all packets within the approved environment; do not send real policy material to an external model while D09 is open. The tool does not invoke any provider. The default worker execution is unchanged. No production activation has been performed.

Policy governance UI now supports a precomputed query vector, scoped source retrieval, proposal JSON preparation, fresh citation validation, and explicit submission to maker/checker review. Governance roles can read published evidence without a second requester role. Deterministic DSL failures are recorded as ENGINE_ERROR, never a PASS or approval. Added SQL regression fixtures for atomic batch replay, false citations and revoked model review; fixed test dollar delimiters. Tests written, not executed. Full compilation, migration replay, CI, merge and deployment remain outstanding.
