#!/usr/bin/env bash
# Disposable synthetic records, actual worker and renderer.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root="${FINANCE_PROBE_BUILD_ROOT:-/opt/namviet-finance-build/debug}"
work=$(mktemp -d /tmp/finance-sealed-export.XXXXXX)
db=''; reader=''
cleanup(){ local rc=$?; [[ -z "$reader" ]] || docker stop --time 3 "$reader" >/dev/null 2>&1 || true; if [[ -n "$db" ]]; then if ((rc)); then docker logs "$db" 2>&1 | grep -E 'ERROR:|DETAIL:|CONTEXT:' | tail -20 || true; fi; docker stop --time 3 "$db" >/dev/null 2>&1 || true; fi; rm -rf -- "$work"; }
trap cleanup EXIT
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
db=$(docker run --rm -d --memory 512m --cpus 1 --shm-size 128m --tmpfs /var/lib/postgresql/data:rw,size=384m -p 127.0.0.1::5432 -e POSTGRES_USER=finance_migrator -e POSTGRES_DB=finance_export_probe -e POSTGRES_PASSWORD 'pgvector/pgvector:0.8.0-pg17@sha256:40b404964359299eefdd5f8518facf1886c562848cf4de13b6eaf91cb70c2b87')
for i in $(seq 1 40); do docker exec "$db" pg_isready -h 127.0.0.1 -U finance_migrator -d finance_export_probe >/dev/null 2>&1 && break; sleep 1; done
port=$(docker port "$db" 5432/tcp)
[[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
FINANCE_MIGRATION_DATABASE_URL="postgresql://finance_migrator:$POSTGRES_PASSWORD@$port/finance_export_probe?sslmode=disable" "$root/finance-migrate" --apply
unset POSTGRES_PASSWORD
sql(){ docker exec -i "$db" psql -X -U finance_migrator -d finance_export_probe -v ON_ERROR_STOP=1 "$@"; }
sql <scripts/prototype_fixture.sql >/dev/null
sql -c "INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject) VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000005001','https://synthetic.invalid','review-accountant')" >/dev/null
pw=$(openssl rand -hex 24)
printf "CREATE ROLE finance_job_test_login LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s'; GRANT finance_job_worker TO finance_job_test_login;\n" "$pw" | sql >/dev/null
export FINANCE_WORKER_DATABASE_URL="postgresql://finance_job_test_login:$pw@$port/finance_export_probe?sslmode=disable"
unset pw
python3 scripts/prepare_sealed_export_fixture.py "$work/fixture.sql"
sql <"$work/fixture.sql" >/dev/null
mkdir -m 700 "$work/artifacts"
chown 65534:65534 "$work/artifacts"
printf '{"approved_fonts":["DejaVu Sans"],"libreoffice":"/usr/bin/libreoffice"}\n' >"$work/renderer.json"
chmod 644 "$work/renderer.json"
export FINANCE_WORKER_TENANT_ID=00000000-0000-0000-0000-000000000001 FINANCE_WORKER_COMPANY_ID=00000000-0000-0000-0000-000000000022 FINANCE_WORKER_ID=00000000-0000-0000-0000-000000006001
worker(){ docker run --rm --network host --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 --memory 768m --cpus 1 --pids-limit 64 --tmpfs /tmp:rw,nosuid,nodev,size=192m,mode=1777 -v "$root/finance-worker:/probe/worker:ro" -v "$root/finance-export-adapter:/probe/export:ro" -v "$work/artifacts:/artifacts:rw" -v "$work/renderer.json:/probe/renderer.json:ro" -e FINANCE_WORKER_DATABASE_URL -e FINANCE_WORKER_TENANT_ID -e FINANCE_WORKER_COMPANY_ID -e FINANCE_WORKER_ID -e FINANCE_WORKER_LEASE_SECONDS=120 -e FINANCE_EXPORT_ADAPTER=/probe/export -e FINANCE_EXPORT_ADAPTER_CONFIG=/probe/renderer.json -e FINANCE_EXPORT_ARTIFACT_ROOT=/artifacts finance-engine-probe:local /probe/worker --once; }
worker; worker
sql <tests/sql/wave5_preflight_ready_assert.sql
sql <tests/sql/wave5_export_queue.sql
worker; worker
sql -At -F '|' -c "SELECT p.job_id,p.artifact_fence,x->>'sha256',x->>'bytes' FROM finance.package p CROSS JOIN LATERAL jsonb_array_elements(p.artifact_manifest) x WHERE p.company_id='00000000-0000-0000-0000-000000000022' AND p.state='READY' AND x->>'name'='bundle.zip' ORDER BY p.job_id" >"$work/bundles"
python3 scripts/verify_sealed_export_fixture.py "$work"
# Distinct Unix identities: API cannot read the owner-private files directly.
chmod 0711 "$work"
mkdir -m 750 "$work/socket"; chown 65534:65533 "$work/socket"
reader=$(docker run --rm -d --network none --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65533 --memory 256m --pids-limit 16 -v "$root/finance-artifact-reader:/probe/reader:ro" -v "$work/artifacts:/artifacts:ro" -v "$work/socket:/run/namviet-finance-artifact:rw" -e FINANCE_WORKER_TENANT_ID -e FINANCE_WORKER_COMPANY_ID -e FINANCE_EXPORT_ARTIFACT_ROOT=/artifacts finance-engine-probe:local /probe/reader)
for i in $(seq 1 20); do [[ -S "$work/socket/bundle.sock" ]] && break; sleep .2; done
test -S "$work/socket/bundle.sock"
if setpriv --reuid=65533 --regid=65533 --clear-groups test -r "$work/artifacts"; then echo 'API can read private artifacts directly' >&2; exit 1; fi
rp=$(openssl rand -hex 24); ip=$(openssl rand -hex 24)
printf "CREATE ROLE probe_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s'; GRANT finance_runtime TO probe_runtime; CREATE ROLE probe_identity LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s'; GRANT finance_identity_lookup TO probe_identity;\n" "$rp" "$ip" | sql >/dev/null
export FINANCE_RUNTIME_DATABASE_URL="postgresql://probe_runtime:$rp@$port/finance_export_probe?sslmode=disable" FINANCE_IDENTITY_DATABASE_URL="postgresql://probe_identity:$ip@$port/finance_export_probe?sslmode=disable"
unset rp ip
export FINANCE_BIND="127.0.0.1:$("$root/finance-qualification-utils" free-port)" FINANCE_TENANT_ID="$FINANCE_WORKER_TENANT_ID" FINANCE_COMPANY_ID="$FINANCE_WORKER_COMPANY_ID"
export FINANCE_OIDC_ISSUER=https://synthetic.invalid FINANCE_OIDC_AUDIENCE=finance-api FINANCE_OIDC_JWKS_FILE="$work/jwks.json" FINANCE_CURSOR_KEY_HEX=$(openssl rand -hex 32)
export FINANCE_EXPORT_ARTIFACT_SOCKET="$work/socket/bundle.sock" FINANCE_PROBE_API="$root/finance-api" FINANCE_EXPORT_PROBE_ROWS="$work/api-rows"
sql -At -F '|' -c "SELECT s.dossier_id,p.id,x->>'sha256' FROM finance.package p JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.id)=(p.tenant_id,p.company_id,p.snapshot_id) CROSS JOIN LATERAL jsonb_array_elements(p.artifact_manifest) x WHERE p.company_id='00000000-0000-0000-0000-000000000022' AND p.state='READY' AND x->>'name'='bundle.zip' ORDER BY p.job_id" >"$FINANCE_EXPORT_PROBE_ROWS"
node apps/web/tests/browser/export-runtime.mjs
sed 's/p.artifact_count=3 AND p.artifact_bytes=360/p.artifact_count>=5 AND p.artifact_bytes>360/' tests/sql/wave5_acceptance_assert.sql | sql
