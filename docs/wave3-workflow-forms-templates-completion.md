# Wave 3 implementation evidence (draft, not acceptance)

Scope decision: the active SPEC uses a DAG, not numbered waves. This follow-on branch groups E18 (workflow), E19 (forms), E20 (templates) after E16/E17. Base: Wave 2 commit f0cfed7cd10d8c4a1cf8d65001c74d75283239f0.

| Requirement | Implemented in this increment | Remaining evidence / implementation |
|---|---|---|
| E18-R01/R02 | Owner-scoped snapshot history; immutable sealed form projection verifies FORM member digest, never substitutes latest schema | Full lifecycle and reservation/review concurrency acceptance; integration dependency gates |
| E18-R03/R04 | Existing review/exception/handoff code retained; no new authority | Review, expiry, reconciliation and handoff gap analysis and negative tests |
| E19-R01/R02 | Same typed compiler used by server-side designer preview, per-field visibility/required/error feedback | Real API/UI test, server validation bound to actual open revision data |
| E19-R03 | Exact registry version read; non-mutating compatible-source migration preview; historical sealed schema read | Pin form on initial open revision, not only seal; migration must never mutate old dossier |
| E19-R04 | Editable JSON field designer, draft revision, preview and version retrieval; existing maker/checker publication retained | Visual field designer improvements, real maker/checker test |
| E20-R01 | Harden actual OOXML adapter against encoded DTD/entity declarations, unsafe relationships, case collisions, active fields/macros/formulas and attribute placeholders | Approved font/mapping registry, safe static PDF validation, verified renderer isolation |
| E20-R02 | Deterministic ZIP entries and bounded input; Vietnamese source substitution fixture | Actual document conversion, pagination, locale/Decimal formatting |
| E20-R03/R04 | Existing sealed material and worker verified storage path retained; regression fixtures written | Original attachment packaging, cleanup, package manifest validation, real storage failure and replay tests |

No migration was added in this increment. Existing policy and financial mutations are untouched. Draft-only implementation; no D05/D09 or G01 approvals are inferred. Historical snapshot reads use existing owner RLS and exact sealed schema; snapshots without embedded form are unavailable, not fabricated. OOXML formula/active-field support is intentionally disallowed in the supported subset pending a reviewed safe interpreter and sandbox design. No CI, compilation, test execution, merge or deployment was requested/performed. No SPEC task is marked DONE.

## Second increment: revision pin and sealed originals

Forward migrations 346 and 347 add an immutable revision/form binding at creation, first preflight fallback for unbound revisions, historical owner projection, guard against a different form at READY seal, and lease-scoped original-document material. Existing unbound revisions are not retroactively assigned a historical schema; if no effective published form exists, initial pin is deferred. Existing selector (highest published version, then UUID) preserved. No automatic policy migration or mutation of prior revision. The dynamic UI renders typed fields and validates candidate inputs on the server; it does not persist user values or certify evidence.

Export worker reads exactly the sealed document IDs and verifies original bytes/hash (S3 version or synthetic immutable fixture), checks completeness and passes original packets to the isolated converter. Original bytes and ordered index are included in the ZIP; receipt is compared against sealed digest/name/size before independent artifact readback and existing completion. Explicit provisional bounds: 64 originals, 24 MiB total originals, 25 MiB template, 120 MiB input. Large packages fail closed; streaming and independently validating ZIP contents are remaining work. Existing signed access/verified completion path retained. Added synthetic original-byte/tampering and PostgreSQL pin test fixtures. No test, compilation, migration replay, CI, merge or Live execution performed. Shared migration approval and previous acceptance gates are still outstanding.
