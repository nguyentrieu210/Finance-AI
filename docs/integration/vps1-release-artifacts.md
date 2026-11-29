# VPS1 release artifact handoff

The legacy scripts/deploy_vps1.sh performs local builds. Do not invoke its deploy mode on VPS1 under the deploy-only policy. The new Finance release artifacts workflow packages API, worker, migrator and frontend on GitHub Actions after successful main Foundation push and system-gates, from the exact candidate SHA. It does not deploy or authorize release.

## Verified host baseline (2026-11-29)

- Milion VPS1 Debian 13 x86_64, glibc 2.41; local http://127.0.0.1:18194/health/ready and https://namviet.gpcds.site/health/ready returned HTTP 200.
- Source main 4eb35d7c1a95e4c65d47cd50461044eb50861657; installed API /usr/local/lib/namviet-finance/finance-api; database ledger 68 successful migrations, max 20261128030900.
- lt.gpcds.site does not resolve on VPS1. Do not cut traffic over without verified target and certificate.

## Gated handoff

1. Integrate stacked changes only after required tests and review. Verify successful main Foundation and artifact job for exact SHA; obtain SPEC G04/G05 approvals as applicable. Keep external DO/ERP disabled unless approved.
2. Retrieve artifact from trusted run to restricted staging directory. Verify archive hash before extraction, reject absolute paths, traversal and links; verify SHA256SUMS and BUILD_INFO against approved commit. Check ldd and platform compatibility. Do not compile on VPS1.
3. Verify migration checksum continuity and rehearse upgrade/rollback on approved staging clone of actual baseline. Take a protected verified pre-migration backup. No incompatible change without approved recovery plan.
4. Use prebuilt migrator with protected credentials, preserve prior binaries and frontend release, install prebuilt artifacts with controlled service cutover. Configure worker only with approved scoped credentials/storage. Recheck readiness, auth, isolation and reconciliation; record installed SHA and migration ledger. Source checkout alone is not deployment proof.
5. On deviation stop release, preserve audit/evidence, use rehearsed rollback or forward repair. No automatic database restore or external dispatch.

Status: workflow authored, not executed; no artifact yet, no main merge or production change. Does not replace SPEC or deployment approval.
