-- E23 immutable quarantine ledger, not a reference_snapshot or payment ledger.
-- Full-history synthetic snapshots only; never activate financial facts here.
CREATE TABLE finance.erp_stage_snapshot (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 as_of_unix_s bigint NOT NULL CHECK(as_of_unix_s>0),
 fresh_until_unix_s bigint NOT NULL CHECK(fresh_until_unix_s>as_of_unix_s),
 source_digest bytea NOT NULL CHECK(octet_length(source_digest)=32),
 events jsonb NOT NULL CHECK(jsonb_typeof(events)='array' AND jsonb_array_length(events)<=2000 AND octet_length(events::text)<=2097152),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,as_of_unix_s),
 FOREIGN KEY(tenant_id,company_id) REFERENCES finance.company(tenant_id,id)
);
ALTER TABLE finance.erp_stage_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.erp_stage_snapshot FORCE ROW LEVEL SECURITY;
CREATE TRIGGER erp_stage_snapshot_immutable BEFORE UPDATE OR DELETE ON finance.erp_stage_snapshot
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.erp_stage_snapshot TO finance_workflow_writer;
CREATE POLICY erp_stage_worker ON finance.erp_stage_snapshot TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND finance.worker_scope_allowed(tenant_id,company_id))
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND finance.worker_scope_allowed(tenant_id,company_id));

CREATE FUNCTION finance.runtime_stage_erp_snapshot(t uuid,c uuid,sid uuid,as_of_s bigint,fresh_s bigint,source bytea,rows jsonb)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior finance.erp_stage_snapshot%ROWTYPE; latest finance.erp_stage_snapshot%ROWTYPE;
 now_s bigint:=floor(extract(epoch FROM clock_timestamp()))::bigint;
 item jsonb; index_no integer:=0; target jsonb; amount numeric; reversed numeric;
BEGIN
 IF (t,c) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company()) OR NOT finance.worker_scope_allowed(t,c)
 THEN RAISE EXCEPTION 'ERP stage scope' USING ERRCODE='42501'; END IF;
 IF sid IS NULL OR sid='00000000-0000-0000-0000-000000000000' OR as_of_s IS NULL OR fresh_s IS NULL
 OR as_of_s<=0 OR as_of_s>now_s OR fresh_s<=now_s OR fresh_s-as_of_s NOT BETWEEN 1 AND 86400
 OR source IS NULL OR octet_length(source)<>32 OR jsonb_typeof(rows) IS DISTINCT FROM 'array'
 THEN RAISE EXCEPTION 'ERP stage metadata' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(rows)>2000 OR octet_length(rows::text)>2097152
 THEN RAISE EXCEPTION 'ERP stage bounds' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.erp.stage/v1/'||t||'/'||c,0));
 SELECT x.* INTO prior FROM finance.erp_stage_snapshot x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,sid);
 IF FOUND THEN
  IF (prior.as_of_unix_s,prior.fresh_until_unix_s,prior.source_digest,prior.events) IS DISTINCT FROM (as_of_s,fresh_s,source,rows)
  THEN RAISE EXCEPTION 'ERP snapshot replay conflict' USING ERRCODE='23514'; END IF;
  RETURN 'REPLAYED';
 END IF;
 SELECT x.* INTO latest FROM finance.erp_stage_snapshot x WHERE (x.tenant_id,x.company_id)=(t,c)
 ORDER BY x.as_of_unix_s DESC LIMIT 1;
 IF FOUND THEN
  IF as_of_s<=latest.as_of_unix_s OR jsonb_array_length(rows)<jsonb_array_length(latest.events)
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(latest.events) WITH ORDINALITY prev(value,ord)
    WHERE rows->((prev.ord-1)::integer) IS DISTINCT FROM prev.value)
  THEN RAISE EXCEPTION 'ERP snapshot rewrites prior history' USING ERRCODE='23514'; END IF;
 END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(rows) LOOP
  index_no:=index_no+1;
  IF jsonb_typeof(item) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'ERP event schema' USING ERRCODE='22023'; END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(item))<>7
  OR NOT(item ?& ARRAY['id','sequence','kind','amount','currency','digest','reverses'])
  OR COALESCE(item->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR item->>'id'='00000000-0000-0000-0000-000000000000'
  OR item->>'sequence' IS DISTINCT FROM index_no::text
  OR COALESCE(item->>'kind','') NOT IN ('PAYMENT','SETTLEMENT','REVERSAL')
  OR jsonb_typeof(item->'amount') IS DISTINCT FROM 'string'
  OR COALESCE(item->>'amount','') !~ '^[0-9]{1,20}([.][0-9]{1,8})?$'
  OR COALESCE(item->>'currency','') !~ '^[A-Z]{3}$'
  OR COALESCE(item->>'digest','') !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'ERP event invalid' USING ERRCODE='22023'; END IF;
  amount:=(item->>'amount')::numeric;
  IF amount<=0 OR EXISTS(SELECT 1 FROM jsonb_array_elements(rows) WITH ORDINALITY p(v,o)
     WHERE p.o<index_no AND p.v->>'id'=item->>'id')
  THEN RAISE EXCEPTION 'duplicate ERP event or invalid amount' USING ERRCODE='23514'; END IF;
  IF item->>'kind'='REVERSAL' THEN
   SELECT p.v INTO target FROM jsonb_array_elements(rows) WITH ORDINALITY p(v,o)
   WHERE p.o<index_no AND p.v->>'id'=item->>'reverses' AND p.v->>'kind' IN ('PAYMENT','SETTLEMENT')
   AND p.v->>'currency'=item->>'currency';
   IF NOT FOUND THEN RAISE EXCEPTION 'missing reversal target' USING ERRCODE='23514'; END IF;
   SELECT COALESCE(sum((p.v->>'amount')::numeric),0) INTO reversed
   FROM jsonb_array_elements(rows) WITH ORDINALITY p(v,o)
   WHERE p.o<index_no AND p.v->>'reverses'=item->>'reverses';
   IF reversed+amount>(target->>'amount')::numeric THEN RAISE EXCEPTION 'reversal exceeds original' USING ERRCODE='23514'; END IF;
  ELSIF item->'reverses' IS DISTINCT FROM 'null'::jsonb
  THEN RAISE EXCEPTION 'unexpected reversal target' USING ERRCODE='23514'; END IF;
 END LOOP;
 INSERT INTO finance.erp_stage_snapshot(tenant_id,company_id,id,as_of_unix_s,fresh_until_unix_s,source_digest,events)
 VALUES(t,c,sid,as_of_s,fresh_s,source,rows);
 RETURN 'STAGED';
END $$;
ALTER FUNCTION finance.runtime_stage_erp_snapshot(uuid,uuid,uuid,bigint,bigint,bytea,jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_stage_erp_snapshot(uuid,uuid,uuid,bigint,bigint,bytea,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_stage_erp_snapshot(uuid,uuid,uuid,bigint,bigint,bytea,jsonb) TO finance_job_worker;
