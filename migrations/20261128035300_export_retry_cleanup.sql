-- Reclaim only terminal failed export attempts that cannot be referenced by
-- a successful package. A leased/active or successful fence is never returned.
GRANT SELECT ON finance.inbox TO finance_workflow_writer;
CREATE POLICY export_cleanup_inbox_read ON finance.inbox FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND finance.worker_scope_allowed(tenant_id,company_id));
CREATE FUNCTION finance.runtime_export_cleanup_fences(t uuid,c uuid,j uuid)
RETURNS TABLE(fence bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT a.fence FROM finance.job_attempt a
 JOIN finance.job q ON (q.tenant_id,q.company_id,q.id)=(a.tenant_id,a.company_id,a.job_id)
 JOIN finance.package p ON (p.tenant_id,p.company_id,p.job_id)=(q.tenant_id,q.company_id,q.id)
 WHERE (a.tenant_id,a.company_id,a.job_id)=(t,c,j)
 AND (t,c)=(finance.scope_tenant(),finance.scope_company()) AND finance.worker_scope_allowed(t,c)
 AND a.state IN ('EXPIRED','RETRY','DEAD') AND a.finished_at IS NOT NULL
 AND NOT (q.state='LEASED' AND q.fence=a.fence)
 AND p.artifact_fence IS DISTINCT FROM a.fence
 AND NOT EXISTS(SELECT 1 FROM finance.inbox i WHERE (i.tenant_id,i.company_id,i.event_id,i.fence)=(t,c,j,a.fence))
 ORDER BY a.fence LIMIT 3
$$;
ALTER FUNCTION finance.runtime_export_cleanup_fences(uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_export_cleanup_fences(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_export_cleanup_fences(uuid,uuid,uuid) TO finance_job_worker;
