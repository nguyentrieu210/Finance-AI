-- Bounded keyset scan of terminal failed export attempts. No arbitrary
-- filesystem path or tenant can be supplied to the cleanup worker.
CREATE FUNCTION finance.runtime_export_janitor(t uuid,c uuid,after_job uuid,after_fence bigint,n integer)
RETURNS TABLE(job_id uuid,fence bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT a.job_id,a.fence FROM finance.job_attempt a
 JOIN finance.package p ON (p.tenant_id,p.company_id,p.job_id)=(a.tenant_id,a.company_id,a.job_id)
 JOIN finance.job q ON (q.tenant_id,q.company_id,q.id)=(a.tenant_id,a.company_id,a.job_id)
 WHERE (a.tenant_id,a.company_id)=(t,c)
 AND (t,c)=(finance.scope_tenant(),finance.scope_company()) AND finance.worker_scope_allowed(t,c)
 AND n BETWEEN 1 AND 32 AND after_job IS NOT NULL AND after_fence BETWEEN 0 AND 3
 AND (a.job_id,a.fence)>(after_job,after_fence)
 AND a.state IN ('EXPIRED','RETRY','DEAD') AND a.finished_at<statement_timestamp()-interval '10 minutes'
 AND NOT(q.state='LEASED' AND q.fence=a.fence)
 AND p.artifact_fence IS DISTINCT FROM a.fence
 AND NOT EXISTS(SELECT 1 FROM finance.inbox i WHERE (i.tenant_id,i.company_id,i.event_id,i.fence)=(t,c,a.job_id,a.fence))
 ORDER BY a.job_id,a.fence LIMIT CASE WHEN n BETWEEN 1 AND 32 THEN n ELSE 0 END
$$;
ALTER FUNCTION finance.runtime_export_janitor(uuid,uuid,uuid,bigint,integer) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_export_janitor(uuid,uuid,uuid,bigint,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_export_janitor(uuid,uuid,uuid,bigint,integer) TO finance_job_worker;
