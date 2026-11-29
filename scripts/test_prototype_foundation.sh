#!/usr/bin/env bash
set -euo pipefail
mode="${1:---full}"
if [[ "$#" -gt 1 || ( "$mode" != "--full" && "$mode" != "--api-smoke" ) ]]; then
  echo "Usage: $0 [--full|--api-smoke]" >&2
  exit 64
fi
cd "$(dirname "$0")/.."
image='pgvector/pgvector:0.8.0-pg17@sha256:40b404964359299eefdd5f8518facf1886c562848cf4de13b6eaf91cb70c2b87'
migrator="${FINANCE_MIGRATOR_BIN:-target/debug/finance-migrate}"
test -x "$migrator"
password="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
cid="$(docker run -d --rm --cpus 1 --memory 512m --shm-size 128m --tmpfs /var/lib/postgresql/data:rw,size=384m -p 127.0.0.1::5432 -e POSTGRES_USER=finance_migrator -e POSTGRES_DB=finance_prototype -e POSTGRES_PASSWORD="$password" "$image")"
trap 'docker stop --time 5 "$cid" >/dev/null 2>&1 || true' EXIT
for attempt in $(seq 1 60); do
  if docker exec "$cid" pg_isready -h 127.0.0.1 -U finance_migrator -d finance_prototype >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$cid" pg_isready -h 127.0.0.1 -U finance_migrator -d finance_prototype
port="$(docker port "$cid" 5432/tcp)"
[[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
url="postgresql://finance_migrator:$password@$port/finance_prototype?sslmode=disable"
unset password
if ! FINANCE_MIGRATION_DATABASE_URL="$url" "$migrator" --apply; then
  # Disposable synthetic DB only; migration diagnostics contain no real records.
  docker logs "$cid" 2>&1 | grep -E 'ERROR:|HINT:|DETAIL:|LINE [0-9]+:' | tail -20 >&2 || true
  exit 1
fi
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/prototype_fixture.sql
runtime_pw="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
# Ephemeral non-privileged login in this disposable DB. Never share migration credentials.
printf "CREATE ROLE finance_test_login LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s';\nGRANT finance_runtime TO finance_test_login;\n" "$runtime_pw" | docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 >/dev/null
runtime_url="postgresql://finance_test_login:$runtime_pw@$port/finance_prototype?sslmode=disable"
unset runtime_pw
if [[ -n "${FINANCE_PROTOTYPE_TEST_BIN:-}" ]]; then
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" "$FINANCE_PROTOTYPE_TEST_BIN" --ignored --exact real_database_transaction_and_scope
else
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" cargo test --locked -p finance-core --test prototype_db -- --ignored --exact real_database_transaction_and_scope
fi
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/prototype_assert.sql
worker_pw="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
printf "CREATE ROLE finance_job_test_login LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s';\nGRANT finance_job_worker TO finance_job_test_login;\nINSERT INTO finance.worker_scope(login_name,tenant_id,company_id) VALUES ('finance_job_test_login','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a');\n" "$worker_pw" | docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 >/dev/null
worker_url="postgresql://finance_job_test_login:$worker_pw@$port/finance_prototype?sslmode=disable"
unset worker_pw
if [[ -n "${FINANCE_JOBS_TEST_BIN:-}" ]]; then
 FINANCE_JOB_TEST_DATABASE_URL="$worker_url" "$FINANCE_JOBS_TEST_BIN" --ignored --exact durable_jobs_real_database
else
 FINANCE_JOB_TEST_DATABASE_URL="$worker_url" cargo test --locked -p finance-core --test jobs_db -- --ignored --exact durable_jobs_real_database
fi
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/jobs_assert.sql
if [[ -n "${FINANCE_AUDIT_TEST_BIN:-}" ]]; then
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" "$FINANCE_AUDIT_TEST_BIN" --ignored --exact scoped_audit_real_database
else
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" cargo test --locked -p finance-audit --test audit_db -- --ignored --exact scoped_audit_real_database
fi
identity_pw="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
printf "CREATE ROLE finance_identity_test_login LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s';\nGRANT finance_identity_lookup TO finance_identity_test_login;\n" "$identity_pw" | docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 >/dev/null
identity_url="postgresql://finance_identity_test_login:$identity_pw@$port/finance_prototype?sslmode=disable"
unset identity_pw
if [[ -n "${FINANCE_IDENTITY_TEST_BIN:-}" ]]; then
 FINANCE_IDENTITY_TEST_DATABASE_URL="$identity_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" "$FINANCE_IDENTITY_TEST_BIN" --ignored --exact tests::identity_real_database
else
 FINANCE_IDENTITY_TEST_DATABASE_URL="$identity_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" cargo test --locked -p finance-identity --lib -- --ignored --exact tests::identity_real_database
fi
if [[ -n "${FINANCE_PERMISSION_TEST_BIN:-}" ]]; then
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" "$FINANCE_PERMISSION_TEST_BIN" --ignored --exact permission_revocation_real_database
else
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" cargo test --locked -p finance-core --test permission_db -- --ignored --exact permission_revocation_real_database
fi
if [[ -n "${FINANCE_ORG_TEST_BIN:-}" ]]; then
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" "$FINANCE_ORG_TEST_BIN" --ignored --exact organization_real_database
else
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" cargo test --locked -p finance-organization --test lifecycle_db -- --ignored --exact organization_real_database
fi
if [[ -n "${FINANCE_BINDING_TEST_BIN:-}" ]]; then
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_IDENTITY_TEST_DATABASE_URL="$identity_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" "$FINANCE_BINDING_TEST_BIN" --ignored --exact authenticated_commands_real_database
else
 FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_IDENTITY_TEST_DATABASE_URL="$identity_url" FINANCE_AUDIT_TEST_ADMIN_URL="$url" cargo test --locked -p finance-organization --test binding_db -- --ignored --exact authenticated_commands_real_database
fi
bash scripts/test_document_metadata.sh "$cid"
bash scripts/test_financial_reservation.sh "$cid"
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/financial_lifecycle_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/dossier_fixture.sql
FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_IDENTITY_TEST_DATABASE_URL="$identity_url" cargo test --locked -p finance-api --test organizations_db -- --ignored --exact scoped_organization_http_real_database
if [[ "$mode" == "--api-smoke" ]]; then
  echo 'PASS: targeted real database/API smoke only; NOT a full technical gate'
  exit 0
fi
FINANCE_JOB_TEST_DATABASE_URL="$worker_url" cargo test --locked -p finance-worker --test runtime_db -- --ignored --exact worker_binary_processes_export_with_fenced_adapter_receipt
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/dossier_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/form_lifecycle_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/policy_version_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/reference_import_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/knowledge_retrieval_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/policy_impact_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/policy_wave2_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/policy_worker_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/revision_form_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/waiver_revocation_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < scripts/verified_risk_projection_assert.sql
FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_IDENTITY_TEST_DATABASE_URL="$identity_url" cargo test --locked -p finance-api --test organizations_db -- --ignored --exact complete_api_contracts_real_database
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_snapshot_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_settlement_lifecycle.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_payment_advance_binding.sql
FINANCE_JOB_TEST_DATABASE_URL="$worker_url" cargo test --locked -p finance-worker --test runtime_db -- --ignored --exact worker_binary_processes_wave5_preflights
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_preflight_ready_assert.sql
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_export_queue.sql
FINANCE_JOB_TEST_DATABASE_URL="$worker_url" cargo test --locked -p finance-worker --test runtime_db -- --ignored --exact worker_binary_processes_wave5_exports
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_acceptance_assert.sql
# Capacity probe runs last so bulk synthetic rows cannot change earlier acceptance fixtures.
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_capacity_fixture.sql
FINANCE_PROTOTYPE_TEST_DATABASE_URL="$runtime_url" FINANCE_IDENTITY_TEST_DATABASE_URL="$identity_url" cargo test --locked -p finance-api --test wave5_capacity_db -- --ignored --exact synthetic_capacity_real_database --nocapture
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 -f - < tests/sql/wave5_capacity_assert.sql
# Independent crash scenario after existing fixtures and count assertions.
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO finance.company(tenant_id,id,code,name)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021','W5CRASH','Synthetic crash scope');
INSERT INTO finance.worker_scope(login_name,tenant_id,company_id)
VALUES('finance_job_test_login','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021');
INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000021',
 '00000000-0000-0000-0000-000000005101','00000000-0000-0000-0000-000000005102',
 '00000000-0000-0000-0000-000000005103','DOSSIER_CREATED');
SQL
FINANCE_JOB_TEST_DATABASE_URL="$worker_url" cargo test --locked -p finance-core --test jobs_db -- --ignored --exact worker_process_crash_recovery --nocapture
docker exec -i "$cid" psql -X -U finance_migrator -d finance_prototype -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE j uuid := '00000000-0000-0000-0000-000000005101';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM finance.job WHERE id=j AND state='SUCCEEDED' AND fence=2 AND attempts=2)
 OR (SELECT count(*) FROM finance.job_attempt WHERE job_id=j)<>2
 OR NOT EXISTS(SELECT 1 FROM finance.job_attempt WHERE job_id=j AND fence=1 AND state='EXPIRED')
 OR NOT EXISTS(SELECT 1 FROM finance.job_attempt WHERE job_id=j AND fence=2 AND state='SUCCEEDED')
 OR (SELECT count(*) FROM finance.inbox WHERE event_id=j)<>1
 OR NOT EXISTS(SELECT 1 FROM finance.inbox WHERE event_id=j AND fence=2)
 THEN RAISE EXCEPTION 'worker process recovery invariant failed'; END IF;
END $$;
SQL
unset url runtime_url worker_url identity_url
echo 'PASS: real PostgreSQL synthetic prototype atomic command, replay, RLS and scoped FK'
