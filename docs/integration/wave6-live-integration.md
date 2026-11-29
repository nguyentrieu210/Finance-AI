# Wave 6 — Live integration and production readiness

Execution grouping of existing SPEC 001 tasks X01–X03 and G05. It is NOT a new normative SPEC, does not change public ports, and does not replace the G02–G05 dependency graph. Stacked on Wave 5 PR #28; G04 and E23-06 are not assumed complete.

| Work | Scope | Required proof | State |
|---|---|---|---|
| W6.0 | Evidence intake, mapping and release checklist | offline validation and negative tests | authored, CI pending |
| W6.1 / X01 | Obtain authorized vendor contracts, sandbox access, ownership, scope and mapping | independent approved evidence | BLOCKED |
| W6.2 / X02 | DO real adapter with external idempotency and authenticated status | sandbox dispatch, lost ack lookup, duplicate/conflict/reorder, scope and signature rejection | BLOCKED on X01 and E23-06 |
| W6.3 / X03 | ERP read-only adapter | authoritative coverage/freshness, payment and reversal, replay and scope | BLOCKED on X01 and E23-06 |
| W6.4 / G05 | Integrated release, controlled rollout and rollback | G04, X02, X03, owner and security approval, real reconciliation and rehearsal | BLOCKED |

## What already exists

E23 has typed Rust ports, custom signed bridge protocol, callback verification, durable observation reconciliation and ERP staging. These are not confirmed vendor protocols. Existing/manual handoff remains available; do not enable outbound dispatch or infer payment from an acknowledgement.

## X01 handoff to external integration owners

Supply the DO and ERP API/version documents (including error schemas, rate limits, idempotency guarantees and pagination/cursor semantics), test tenant/company identifiers and isolation model, approved sandbox host and egress/TLS requirements, credential provisioning and rotation procedure, and named integration/data/security owners. Provide versioned mapping: internal dossier, revision, sealed package, external object, status and authoritative evidence; ERP reference coverage, watermark, currency and decimal scale, observed event ID, original payment and reversal ID. DO acknowledgements must remain distinct from approval. ERP credentials must be read-only. Never commit tokens, actual credentials, source documents or unredacted financial logs. A credential vault reference is not a credential and a test receipt is not approval.

## Acceptance and rollback

X02 must demonstrate same command replay without double dispatch, timeout after remote acceptance followed by authoritative lookup, rejection of conflicts/reordered or cross-company observations and signature failures. X03 must prove incomplete/stale imports fail closed, idempotent duplicate events, verified payment/reversal with exact currency and amounts and no transfer endpoint. Keep unknown state unresolved; never release a reservation merely because of timeout.

Before G05: rerun every gate on the integrated candidate, complete G04 owner evidence, review scoped permissions and approved traffic, rehearse backups and restore on staging, stage one approved pilot company and reconcile all external IDs, outstanding holds and observed effects with the authoritative ledger. Disable connector dispatch/ingestion on deviation, preserve audit and pending unknown events, use authorized manual reconciliation and restore only under an approved recovery procedure. No data deletion or irreversible change is part of this wave preparation.

## Evidence inventory

Copy `docs/integration/wave6-evidence.template.json` to an approved restricted evidence location. Populate only opaque artifact/review references, SHA-256 digests and the exact candidate commit. It is an inventory of review materials, not a trusted signature or approval mechanism. Do not put actual secrets or business data in it.

```sh
cargo test --locked -p finance-tools --bin finance-wave6-evidence
cargo run --locked -p finance-tools --bin finance-wave6-evidence -- docs/integration/wave6-evidence.template.json
```

The template intentionally returns exit 1 (blocked). Complete references return exit 0 for inventory completeness ONLY, still `release_authorized: false`. The reviewer must independently verify actual artifacts, hashes, scope, approval and dependencies. A synthetic test cannot satisfy X01/X02/X03 or G05. E23-06 remains an additional prerequisite checked by integration lead; this helper never declares a task DONE.
