# Wave 4 execution scope — E21–E24

Draft stacked on PR #26 at 67edb9085a444f34099d9303bbb6ac2c743d002c. SPEC plan is a DAG; this wave grouping is an implementation choice, not a new approval gate. Prior waves are not accepted yet.

| Engine | Implemented this increment | Remaining |
|---|---|---|
| E21 Risk | deterministic advisory duplicate/near-match/vendor bank/approved amount threshold calculations and synthetic tests | authorized fact projection, persisted signals, case assignment and evidence review, approved blocking escalation |
| E22 Audit | checkpoint-to-head segment verification and tamper/truncation tests | independent checkpoint storage and scoped export, legal hold and retention owner decision |
| E23 Integration | signed callback verifier for proposed bridge, exact binding and timestamp checks, regression tests | durable callback inbox, sequence replay and reconciliation worker, authorized vendor sandbox and ERP ingestion |
| E24 Analytics | requester-scoped queue age and rule coverage current revision metrics via workflow read port and dashboard | authorized company reports, time-range/timezone cohorts, active time evidence, dead-letter/stale reference indicators and audited CSV |

No production DO/ERP transport, no actual payment or approval action, no destructive retention processing. Callback signature proves integrity under the configured key, not actual vendor authorization; durable replay prevention is still required before exposing ingress. Coverage is observed rule outcomes on current checks, not a claim of complete policy coverage. Queue age measures elapsed time since update, not active handling. Tests written, not executed. D05/D08/D10/D12 and prior technical acceptance remain open; no tasks marked DONE. CI deferred until implementation scope is complete.
