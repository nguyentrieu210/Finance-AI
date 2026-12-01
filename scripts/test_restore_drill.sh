#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

image='pgvector/pgvector:0.8.0-pg17@sha256:40b404964359299eefdd5f8518facf1886c562848cf4de13b6eaf91cb70c2b87'
migrator="${FINANCE_MIGRATOR_BIN:-target/debug/finance-migrate}"
test -x "$migrator"
work="$(mktemp -d)"
password="$(openssl rand -hex 24)"
cid="$(docker run -d --rm --cpus 1 --memory 768m --shm-size 128m --tmpfs /var/lib/postgresql/data:rw,size=512m -p 127.0.0.1::5432 -e POSTGRES_USER=finance_migrator -e POSTGRES_DB=finance_restore_source -e POSTGRES_PASSWORD="$password" "$image")"
trap 'rm -rf "$work"; docker stop --time 5 "$cid" >/dev/null 2>&1 || true' EXIT

for attempt in $(seq 1 60); do
  if docker exec "$cid" pg_isready -h 127.0.0.1 -U finance_migrator -d finance_restore_source >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$cid" pg_isready -h 127.0.0.1 -U finance_migrator -d finance_restore_source
port="$(docker port "$cid" 5432/tcp)"
[[ "$port" =~ ^127\.0\.0\.1:[0-9]+$ ]]
source_url="postgresql://finance_migrator:$password@$port/finance_restore_source?sslmode=disable"
restore_url="postgresql://finance_migrator:$password@$port/finance_restore?sslmode=disable"

if ! FINANCE_MIGRATION_DATABASE_URL="$source_url" "$migrator" --apply; then
  docker logs "$cid" 2>&1 | grep -E 'ERROR:|HINT:|DETAIL:|LINE [0-9]+:|STATEMENT:' | tail -30 >&2 || true
  exit 1
fi
docker exec -i "$cid" psql -X -U finance_migrator -d finance_restore_source -v ON_ERROR_STOP=1 -f - < scripts/prototype_fixture.sql

# Add one chained synthetic audit event so the drill proves more than empty-schema restore.
docker exec -i "$cid" psql -X -U finance_migrator -d finance_restore_source -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SELECT set_config('finance.tenant_id','00000000-0000-0000-0000-000000000001',true);
SELECT set_config('finance.company_id','00000000-0000-0000-0000-00000000000a',true);
SELECT set_config('finance.actor_id','00000000-0000-0000-0000-0000000003e8',true);
INSERT INTO finance.audit_event(
 tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action
) VALUES(
 '00000000-0000-0000-0000-000000000001',
 '00000000-0000-0000-0000-00000000000a',
 '00000000-0000-0000-0000-00000000f003',
 '00000000-0000-0000-0000-0000000003e8',
 '00000000-0000-0000-0000-00000000f001',
 '00000000-0000-0000-0000-00000000f002',
 '00000000-0000-0000-0000-000000000401',
 'AUDIT_READ'
);
COMMIT;
SQL

# Compare exact source/restore inventories and ledger content, not a stale
# hard-coded migration/table count. The migrator separately verifies every
# embedded checksum before and after restore.
inventory() {
  docker exec -i "$cid" psql -X -A -t -U finance_migrator -d "$1" -v ON_ERROR_STOP=1 <<'SQL'
SELECT nspname||'|'||pg_get_userbyid(nspowner)||'|'||COALESCE(nspacl::text,'') FROM pg_namespace WHERE nspname='finance';
SELECT version||'|'||description||'|'||success||'|'||encode(checksum,'hex')
 FROM public._sqlx_migrations ORDER BY version;
SELECT schemaname||'.'||tablename||'|'||tableowner FROM pg_tables WHERE schemaname='finance' ORDER BY tablename;
SELECT p.oid::regprocedure::text||'|'||pg_get_userbyid(p.proowner)||'|'||p.prosecdef||'|'||COALESCE(p.proacl::text,'') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='finance' ORDER BY p.oid::regprocedure::text;
-- pg_restore may represent an explicit default owner ACL as NULL. Compare the
-- complete grantor/grantee/privilege/grant-option tuples, not storage syntax.
-- An explicitly empty ACL remains empty; only NULL means PostgreSQL defaults.
SELECT c.relname||'|'||c.relrowsecurity||'|'||c.relforcerowsecurity||'|'||
 COALESCE((
   SELECT jsonb_agg(jsonb_build_array(a.grantor,a.grantee,a.privilege_type,a.is_grantable)
          ORDER BY a.grantor,a.grantee,a.privilege_type,a.is_grantable)
   FROM aclexplode(CASE WHEN cardinality(c.relacl)=0 THEN NULL::aclitem[] ELSE COALESCE(c.relacl,acldefault('r',c.relowner)) END) a
 )::text,'[]')
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='finance' AND c.relkind IN ('r','p') ORDER BY c.relname;
SELECT tablename||'|'||policyname||'|'||permissive||'|'||roles::text||'|'||cmd FROM pg_policies WHERE schemaname='finance' ORDER BY tablename,policyname;
SQL
}
# pg_dump/pg_restore reparses stored expressions, flattening nested AND/OR
# nodes in the PostgreSQL parse tree. Compare canonical expressions by using
# PostgreSQL itself to reparse BOTH inventories, inside a rolled-back transaction.
# Do not strip parentheses or ignore expression differences.
policy_inventory() {
  docker exec -i "$cid" psql -X -q -A -t -U finance_migrator -d "$1" -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
DO $$
DECLARE p record; stmt text;
BEGIN
 FOR p IN SELECT * FROM pg_policies WHERE schemaname='finance' ORDER BY tablename,policyname LOOP
  stmt:=format('ALTER POLICY %I ON %I.%I',p.policyname,p.schemaname,p.tablename);
  IF p.qual IS NOT NULL THEN stmt:=stmt||format(' USING (%s)',p.qual); END IF;
  IF p.with_check IS NOT NULL THEN stmt:=stmt||format(' WITH CHECK (%s)',p.with_check); END IF;
  IF p.qual IS NOT NULL OR p.with_check IS NOT NULL THEN EXECUTE stmt; END IF;
 END LOOP;
END $$;
SELECT tablename||'|'||policyname||'|'||permissive||'|'||roles::text||'|'||cmd||'|'||COALESCE(qual,'')||'|'||COALESCE(with_check,'') FROM pg_policies WHERE schemaname='finance' ORDER BY tablename,policyname;
ROLLBACK;
SQL
}
# Compare exact audit chain contents rather than just the maximum sequence.
audit_inventory() {
  docker exec -i "$cid" psql -X -A -t -U finance_migrator -d "$1" -v ON_ERROR_STOP=1 <<'SQL'
SELECT to_jsonb(e)::text FROM finance.audit_event e ORDER BY tenant_id,sequence;
SELECT to_jsonb(h)::text FROM finance.audit_chain_head h ORDER BY tenant_id;
SQL
}
audit_inventory finance_restore_source > "$work/source.audit"
test -s "$work/source.audit"
inventory finance_restore_source > "$work/source.inventory"
test -s "$work/source.inventory"
policy_inventory finance_restore_source > "$work/source.policies"
test -s "$work/source.policies"
expected_migrations="$(find migrations -maxdepth 1 -type f -name '*.sql' | wc -l)"
actual_migrations="$(docker exec "$cid" psql -X -A -t -U finance_migrator -d finance_restore_source -c 'SELECT count(*) FROM public._sqlx_migrations WHERE success')"
test "$actual_migrations" -eq "$expected_migrations"

docker exec "$cid" pg_dump -U finance_migrator -d finance_restore_source -Fc > "$work/finance.dump"
test -s "$work/finance.dump"
test "$(stat -c %s "$work/finance.dump")" -lt 67108864

restore_started=$SECONDS
docker exec "$cid" createdb -U finance_migrator finance_restore
docker exec -i "$cid" pg_restore -U finance_migrator -d finance_restore --exit-on-error < "$work/finance.dump"

# A restored SQLx ledger must be accepted without replaying already-applied migrations.
FINANCE_MIGRATION_DATABASE_URL="$restore_url" "$migrator" --apply
inventory finance_restore > "$work/restored.inventory"
diff -u "$work/source.inventory" "$work/restored.inventory"
policy_inventory finance_restore > "$work/restored.policies"
diff -u "$work/source.policies" "$work/restored.policies"
audit_inventory finance_restore > "$work/restored.audit"
diff -u "$work/source.audit" "$work/restored.audit"

docker exec -i "$cid" psql -X -U finance_migrator -d finance_restore -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE head_seq bigint; max_seq bigint;
BEGIN
 IF EXISTS(SELECT 1 FROM public._sqlx_migrations WHERE NOT success) THEN
  RAISE EXCEPTION 'restored migration ledger contains failures';
 END IF;
 IF NOT EXISTS(
  SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace
  WHERE e.extname='vector' AND e.extversion='0.8.0' AND n.nspname='finance'
 ) THEN RAISE EXCEPTION 'restored vector extension mismatch'; END IF;
 IF (SELECT count(*) FROM finance.tenant)<>2
 OR (SELECT count(*) FROM finance.company)<>3
 OR NOT EXISTS(SELECT 1 FROM finance.policy_version WHERE id='00000000-0000-0000-0000-000000001600' AND state='PUBLISHED')
 THEN RAISE EXCEPTION 'restored fixture mismatch'; END IF;
 IF NOT EXISTS(
  SELECT 1 FROM finance.audit_event
  WHERE command_id='00000000-0000-0000-0000-00000000f001'
   AND digest IS NOT NULL AND previous_digest IS NOT NULL
 ) THEN RAISE EXCEPTION 'restored audit event mismatch'; END IF;
 SELECT sequence INTO head_seq FROM finance.audit_chain_head
  WHERE tenant_id='00000000-0000-0000-0000-000000000001';
 SELECT max(sequence) INTO max_seq FROM finance.audit_event
  WHERE tenant_id='00000000-0000-0000-0000-000000000001';
 IF head_seq IS DISTINCT FROM max_seq THEN
  RAISE EXCEPTION 'restored audit chain head mismatch';
 END IF;
END $$;
SQL

restore_seconds=$((SECONDS - restore_started))
test "$restore_seconds" -le 14400
printf 'Synthetic same-cluster restore plus verification: %s seconds; dump: %s bytes\n' "$restore_seconds" "$(stat -c %s "$work/finance.dump")"
# This measures the synthetic drill, not production RPO or disaster recovery.
unset source_url restore_url password
echo 'PASS: real pg_dump/pg_restore synthetic drill preserves migration ledger, schema, fixture and audit chain'
