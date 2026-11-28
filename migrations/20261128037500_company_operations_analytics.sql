-- E24 scoped operational aggregate. Auditor-only draft; no raw payloads,
-- job identifiers or employee PII. All counts use one statement snapshot.
CREATE POLICY analytics_auditor_job_read ON finance.job FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(job.tenant_id,job.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE FUNCTION finance.runtime_company_operations(t uuid,c uuid,a uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'auditor required' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object(
 'definition','company_operations_v1',
 'as_of',to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'queue',(SELECT jsonb_build_object(
  'pending',count(*) FILTER(WHERE status NOT IN ('ACCEPTED','CANCELLED')),
  'needs_input',count(*) FILTER(WHERE status='NEEDS_INPUT'),
  'accounting_review',count(*) FILTER(WHERE status='ACCOUNTING_REVIEW'),
  'oldest_since_update_seconds',max(greatest(0,extract(epoch FROM statement_timestamp()-updated_at)::bigint)) FILTER(WHERE status NOT IN ('ACCEPTED','CANCELLED')),
  'unchanged_over_24h',count(*) FILTER(WHERE status NOT IN ('ACCEPTED','CANCELLED') AND updated_at<statement_timestamp()-interval '24 hours'))
  FROM finance.dossier WHERE (tenant_id,company_id)=(t,c)),
 'jobs',(SELECT jsonb_build_object('queued',count(*) FILTER(WHERE state='QUEUED'),'retry',count(*) FILTER(WHERE state='RETRY'),
  'leased',count(*) FILTER(WHERE state='LEASED'),'dead',count(*) FILTER(WHERE state='DEAD'),
  'expired_lease',count(*) FILTER(WHERE state='LEASED' AND lease_until<=statement_timestamp()),
  'ready_backlog',count(*) FILTER(WHERE state IN ('QUEUED','RETRY') AND available_at<=statement_timestamp()))
  FROM finance.job WHERE (tenant_id,company_id)=(t,c)),
 'reference',(SELECT jsonb_build_object('approved',count(*) FILTER(WHERE state='APPROVED'),
  'expired_approved',count(*) FILTER(WHERE state='APPROVED' AND fresh_until<=statement_timestamp()),
  'fresh_approved',count(*) FILTER(WHERE state='APPROVED' AND as_of<=statement_timestamp() AND fresh_until>statement_timestamp()))
  FROM finance.reference_snapshot WHERE (tenant_id,company_id)=(t,c)),
 'reservations',(SELECT jsonb_build_object('active',count(*) FILTER(WHERE state IN ('RESERVED','COMMITTED','PARTIAL')),
  'reserved_over_24h',count(*) FILTER(WHERE state='RESERVED' AND created_at<statement_timestamp()-interval '24 hours'))
  FROM finance.reservation WHERE (tenant_id,company_id)=(t,c)),
 'reconciliation',(SELECT jsonb_build_object('unresolved',count(*) FILTER(WHERE state<>'RESOLVED'))
  FROM finance.reconciliation_case WHERE (tenant_id,company_id)=(t,c)),
 'external',(SELECT jsonb_build_object('unknown_handoffs',count(*) FILTER(WHERE state='UNKNOWN'),'dispatch_pending',count(*) FILTER(WHERE state='DISPATCH_PENDING'))
  FROM finance.handoff WHERE (tenant_id,company_id)=(t,c)),
 'cost_status','UNKNOWN_NO_APPROVED_COST_LEDGER','active_time_status','UNKNOWN_NO_ACTIVITY_LEDGER'
 ) INTO result;
 RETURN result;
END $$;
ALTER FUNCTION finance.runtime_company_operations(uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_company_operations(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_company_operations(uuid,uuid,uuid) TO finance_runtime;
