#!/usr/bin/env bash
# Disposable real-schema compatibility test, not a SQLx/release gate.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
image=pgvector/pgvector:0.8.0-pg17
docker image inspect "$image" >/dev/null
log=$(mktemp)
cid=$(docker run --pull never --rm -d --network none --cpus 1 --memory 512m --shm-size 128m --tmpfs /var/lib/postgresql/data:rw,size=384m -e POSTGRES_HOST_AUTH_METHOD=trust "$image")
trap 'docker stop "$cid" >/dev/null 2>&1 || true; rm -f "$log"' EXIT
for i in $(seq 1 30); do
 if docker exec "$cid" pg_isready -U postgres >/dev/null 2>&1; then break; fi
 sleep 1
done
sleep 2
{ for f in migrations/*.sql; do [[ "$f" == *20261130039100* ]] && continue; printf '\\echo APPLY %s\nBEGIN;\n' "$f"; cat "$f"; printf '\nCOMMIT;\n'; done; } |
 docker exec -i "$cid" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres >"$log" 2>&1 || { tail -30 "$log"; exit 1; }
printf 'Applied baseline migrations: '; grep -c '^APPLY ' "$log"
cat crates/workflow/sql/finance_sign_storage.candidate.sql \
 crates/workflow/sql/finance_sign_consent.candidate.sql \
 crates/workflow/sql/finance_sign_command.candidate.sql \
 crates/workflow/sql/finance_sign_finalize.candidate.sql \
 crates/documents/sql/document_registry.candidate.sql \
 crates/documents/sql/document_publication.candidate.sql \
 crates/workflow/sql/finance_sign_financial_binding.candidate.sql \
 crates/workflow/sql/tests/real_schema_contract_assertions.sql \
 crates/workflow/sql/tests/financial_binding_assertions.sql \
 crates/workflow/sql/finance_sign_inbox.candidate.sql \
 crates/workflow/sql/tests/inbox_contract_assertions.sql |
 docker exec -i "$cid" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres
{ echo 'BEGIN;'; cat crates/workflow/sql/finance_sign_event_registry.candidate.sql crates/workflow/sql/tests/real_audit_contract_assertions.sql crates/workflow/sql/finance_sign_completion.candidate.sql crates/workflow/sql/tests/completion_contract_assertions.sql; echo 'ROLLBACK;'; } |
 docker exec -i "$cid" psql -X -q -v ON_ERROR_STOP=1 -U postgres -d postgres
