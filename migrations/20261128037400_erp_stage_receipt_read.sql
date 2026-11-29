-- E23 metadata-only staged receipt read. No ERP row contents or activation.
CREATE POLICY erp_stage_auditor_metadata ON finance.erp_stage_snapshot FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(erp_stage_snapshot.tenant_id,erp_stage_snapshot.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE FUNCTION finance.runtime_erp_stage_receipts(t uuid,c uuid,a uuid,after_s bigint,n integer)
RETURNS TABLE(id uuid,as_of_unix_s bigint,fresh_until_unix_s bigint,event_count integer,source_sha256 text,fresh boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.id,s.as_of_unix_s,s.fresh_until_unix_s,jsonb_array_length(s.events),encode(s.source_digest,'hex'),
 s.fresh_until_unix_s>floor(extract(epoch FROM statement_timestamp()))
 FROM finance.erp_stage_snapshot s
 WHERE (s.tenant_id,s.company_id)=(t,c) AND (t,c,a)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 AND n BETWEEN 1 AND 100 AND (after_s IS NULL OR s.as_of_unix_s<after_s)
 ORDER BY s.as_of_unix_s DESC LIMIT CASE WHEN n BETWEEN 1 AND 100 THEN n ELSE 0 END
$$;
ALTER FUNCTION finance.runtime_erp_stage_receipts(uuid,uuid,uuid,bigint,integer) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_erp_stage_receipts(uuid,uuid,uuid,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_erp_stage_receipts(uuid,uuid,uuid,bigint,integer) TO finance_runtime;
