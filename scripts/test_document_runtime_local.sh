#!/usr/bin/env bash
# Explicit isolated local probe only. Never use production database or credentials.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root="${FINANCE_PROBE_BUILD_ROOT:-/opt/namviet-finance-build/debug}"
work=$(mktemp -d /tmp/finance-document-probe.XXXXXX)
db=''; s3=''; scanner=''
cleanup(){
 local rc=$?; if (( rc != 0 )) && [[ -n "$db" ]]; then docker logs "$db" 2>&1 | grep -E "ERROR:|DETAIL:|CONTEXT:|HINT:" | tail -25 || true; fi
 for c in "$scanner" "$s3" "$db"; do [[ -z "$c" ]] || docker stop --time 3 "$c" >/dev/null 2>&1 || true; done
 rm -rf -- "$work"
}
trap cleanup EXIT
export FINANCE_PROBE_API="$root/finance-api"
for bin in finance-api finance-worker finance-migrate finance-s3-provider-probe finance-ocr finance-qualification-utils finance-export-adapter; do test -x "$root/$bin"; done
image='pgvector/pgvector:0.8.0-pg17@sha256:40b404964359299eefdd5f8518facf1886c562848cf4de13b6eaf91cb70c2b87'
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
db=$(docker run --rm -d --cpus 1 --memory 512m --shm-size 128m --tmpfs /var/lib/postgresql/data:rw,size=384m -p 127.0.0.1::5432 -e POSTGRES_USER=finance_migrator -e POSTGRES_DB=finance_document_probe -e POSTGRES_PASSWORD "$image")
for i in $(seq 1 40); do docker exec "$db" pg_isready -U finance_migrator -d finance_document_probe -h 127.0.0.1 >/dev/null 2>&1 && break; sleep 1; done
port=$(docker port "$db" 5432/tcp)
[[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
FINANCE_MIGRATION_DATABASE_URL="postgresql://finance_migrator:$POSTGRES_PASSWORD@$port/finance_document_probe?sslmode=disable" "$root/finance-migrate" --apply
unset POSTGRES_PASSWORD
docker exec -i "$db" psql -X -U finance_migrator -d finance_document_probe -v ON_ERROR_STOP=1 <scripts/prototype_fixture.sql >/dev/null
rp=$(openssl rand -hex 24); ip=$(openssl rand -hex 24); wp=$(openssl rand -hex 24)
printf "CREATE ROLE probe_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s'; GRANT finance_runtime TO probe_runtime; CREATE ROLE probe_identity LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s'; GRANT finance_identity_lookup TO probe_identity; CREATE ROLE probe_worker LOGIN NOINHERIT NOSUPERUSER NOCREATEROLE NOCREATEDB NOBYPASSRLS PASSWORD '%s'; GRANT finance_job_worker TO probe_worker; INSERT INTO finance.worker_scope(login_name,tenant_id,company_id) VALUES ('probe_worker','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a');\n" "$rp" "$ip" "$wp" | docker exec -i "$db" psql -X -U finance_migrator -d finance_document_probe -v ON_ERROR_STOP=1 >/dev/null
export FINANCE_RUNTIME_DATABASE_URL="postgresql://probe_runtime:$rp@$port/finance_document_probe?sslmode=disable"
export FINANCE_IDENTITY_DATABASE_URL="postgresql://probe_identity:$ip@$port/finance_document_probe?sslmode=disable"
export FINANCE_WORKER_DATABASE_URL="postgresql://probe_worker:$wp@$port/finance_document_probe?sslmode=disable"
unset rp ip wp
export MINIO_ROOT_USER="probe$(openssl rand -hex 6)" MINIO_ROOT_PASSWORD=$(openssl rand -hex 24)
s3=$(docker run --rm -d --cpus 1 --memory 384m -e MINIO_ROOT_USER -e MINIO_ROOT_PASSWORD -p 127.0.0.1::9000 --tmpfs /data:rw,size=256m finance-minio-workspace-probe:local server /data)
export FINANCE_S3_PROBE_ENDPOINT="http://$(docker port "$s3" 9000/tcp)"
for i in $(seq 1 30); do curl -fsS --max-time 2 "$FINANCE_S3_PROBE_ENDPOINT/minio/health/ready" >/dev/null 2>&1 && break; sleep 1; done
"$root/finance-s3-provider-probe"
export FINANCE_S3_ENABLED=1 FINANCE_S3_ENDPOINT="$FINANCE_S3_PROBE_ENDPOINT" FINANCE_S3_REGION=us-east-1
export FINANCE_S3_ACCESS_KEY="$MINIO_ROOT_USER" FINANCE_S3_SECRET_KEY="$MINIO_ROOT_PASSWORD"
export FINANCE_S3_STAGING_BUCKET=finance-synthetic-staging FINANCE_S3_QUARANTINE_BUCKET=finance-synthetic-quarantine
unset MINIO_ROOT_USER MINIO_ROOT_PASSWORD
scanner=$(docker run --rm -d --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 --memory 256m --cpus 1 --pids-limit 32 --tmpfs /tmp:rw,nosuid,nodev,size=64m,mode=1777 -p 127.0.0.1::3310 -v "$root/finance-qualification-utils:/probe/qualification:ro" finance-engine-probe:local sh -ec 'mkdir /tmp/db; /probe/qualification clamd-fixture /tmp/db/synthetic.ndb; printf "Foreground yes\nDatabaseDirectory /tmp/db\nTCPSocket 3310\nTCPAddr 0.0.0.0\nStreamMaxLength 25M\nMaxFileSize 25M\nMaxScanSize 25M\nMaxThreads 2\nReadTimeout 15\nCommandReadTimeout 15\nSelfCheck 0\n" >/tmp/clamd.conf; exec clamd --config-file=/tmp/clamd.conf')
export FINANCE_CLAMD_ADDRESS=$(docker port "$scanner" 3310/tcp)
"$root/finance-qualification-utils" clamd-ready "${FINANCE_CLAMD_ADDRESS##*:}"
export FINANCE_CLAMD_ENGINE_SHA256=$(docker exec "$scanner" sh -c 'sha256sum "$(command -v clamd)" | cut -d" " -f1')
docker run --rm --network none --read-only --cap-drop ALL --user 65534:65534 --memory 256m --tmpfs /tmp:rw,size=32m,mode=1777 -v "$root/finance-ocr:/probe/ocr:ro" finance-engine-probe:local sh -ec '/probe/ocr fixture /tmp/invoice.png rows 125000; cat /tmp/invoice.png' > "$work/invoice.png"
export FINANCE_PROBE_PNG="$work/invoice.png"
export FINANCE_BIND="127.0.0.1:$("$root/finance-qualification-utils" free-port)"
export FINANCE_TENANT_ID=00000000-0000-0000-0000-000000000001 FINANCE_COMPANY_ID=00000000-0000-0000-0000-00000000000a
export FINANCE_WORKER_TENANT_ID="$FINANCE_TENANT_ID" FINANCE_WORKER_COMPANY_ID="$FINANCE_COMPANY_ID" FINANCE_WORKER_ID=00000000-0000-0000-0000-000000006001
export FINANCE_OIDC_ISSUER=https://synthetic.invalid FINANCE_OIDC_AUDIENCE=finance-api FINANCE_OIDC_JWKS_FILE="$work/jwks.json" FINANCE_CURSOR_KEY_HEX=$(openssl rand -hex 32)
export FINANCE_PROBE_BUILD_ROOT="$root"
export FINANCE_PROBE_WORKER_SCRIPT="$work/worker.sh"
cat > "$FINANCE_PROBE_WORKER_SCRIPT" <<'WORKER'
#!/bin/bash
set -euo pipefail
root="$FINANCE_PROBE_BUILD_ROOT"
docker run --rm --network host --read-only --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 --memory 768m --cpus 1 --pids-limit 64 --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 --tmpfs /artifacts:rw,nosuid,nodev,size=128m,uid=65534,gid=65534,mode=0700 -v "$root/finance-worker:/probe/worker:ro" -v "$root/finance-export-adapter:/probe/export:ro" -e FINANCE_WORKER_DATABASE_URL -e FINANCE_WORKER_TENANT_ID -e FINANCE_WORKER_COMPANY_ID -e FINANCE_WORKER_ID -e FINANCE_S3_ENABLED -e FINANCE_S3_ENDPOINT -e FINANCE_S3_REGION -e FINANCE_S3_ACCESS_KEY -e FINANCE_S3_SECRET_KEY -e FINANCE_S3_STAGING_BUCKET -e FINANCE_S3_QUARANTINE_BUCKET -e FINANCE_CLAMD_ADDRESS -e FINANCE_CLAMD_ENGINE_SHA256 -e FINANCE_EXPORT_ADAPTER=/probe/export -e FINANCE_EXPORT_ARTIFACT_ROOT=/artifacts -e FINANCE_OCR_TESSERACT=/usr/bin/tesseract -e FINANCE_OCR_TESSDATA_DIR=/usr/share/tesseract-ocr/5/tessdata finance-engine-probe:local /probe/worker --once
WORKER
export FINANCE_LEGACY_DOC_ENABLED=1 # Isolated document integration probe only.
node apps/web/tests/browser/document-runtime.mjs
