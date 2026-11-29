-- Minimal command context; no new table grants to finance_runtime.
CREATE FUNCTION finance.runtime_workspace_dossier_context(t uuid,c uuid,a uuid,d uuid,after_id uuid,n integer)
RETURNS TABLE(id uuid,code text,kind text,status text,revision bigint,version bigint,policy_id uuid,can_request boolean,can_account boolean,can_approve boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT ds.id,ds.code,ds.kind,ds.status,ds.revision,ds.version,
   (SELECT p.id FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.dossier_kind)=(t,c,ds.kind)
    AND p.state='PUBLISHED' AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date
    AND p.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date
    AND (SELECT count(*) FROM finance.policy_version px WHERE (px.tenant_id,px.company_id,px.dossier_kind)=(t,c,ds.kind)
     AND px.state='PUBLISHED' AND px.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date
     AND px.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date)=1),
   auth.requester AND ds.owner_id=a,
   auth.accountant AND ds.owner_id<>a AND EXISTS(SELECT 1 FROM finance.review_assignment ra JOIN finance.dossier_revision dr
    ON (dr.tenant_id,dr.company_id,dr.id)=(ra.tenant_id,ra.company_id,ra.revision_id)
    WHERE (ra.tenant_id,ra.company_id,ra.dossier_id,ra.accountant_id,dr.number)=(t,c,ds.id,a,ds.revision)),
   auth.approver AND ds.owner_id<>a
 FROM finance.dossier ds
 CROSS JOIN LATERAL (SELECT coalesce(bool_or(m.role='REQUESTER'),false) requester,
   coalesce(bool_or(m.role='ACCOUNTANT'),false) accountant,coalesce(bool_or(m.role='FINANCE_APPROVER'),false) approver
   FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
   AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())) auth
 WHERE (t,c,a)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND (ds.tenant_id,ds.company_id)=(t,c) AND (d IS NULL OR ds.id=d) AND ds.id>after_id AND n BETWEEN 1 AND 100
 AND ((auth.requester AND ds.owner_id=a) OR (auth.approver AND ds.owner_id<>a)
 OR (auth.accountant AND ds.owner_id<>a AND EXISTS(SELECT 1 FROM finance.review_assignment ra JOIN finance.dossier_revision dr
 ON (dr.tenant_id,dr.company_id,dr.id)=(ra.tenant_id,ra.company_id,ra.revision_id)
 WHERE (ra.tenant_id,ra.company_id,ra.dossier_id,ra.accountant_id,dr.number)=(t,c,ds.id,a,ds.revision))))
 ORDER BY ds.id LIMIT n
$$;
ALTER FUNCTION finance.runtime_workspace_dossier_context(uuid,uuid,uuid,uuid,uuid,integer) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_workspace_dossier_context(uuid,uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_workspace_dossier_context(uuid,uuid,uuid,uuid,uuid,integer) TO finance_runtime;

-- The same actor-owned authorization boundary as runtime_job_status.
CREATE FUNCTION finance.runtime_workspace_jobs(t uuid,c uuid,a uuid,after_id uuid,n integer)
RETURNS TABLE(id uuid,state text,attempt bigint,progress bigint,error_code text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT r.id,r.state,r.attempt,r.progress,r.error_code
 FROM finance.outbox o CROSS JOIN LATERAL finance.runtime_job_status(t,c,a,o.id) r
 WHERE (o.tenant_id,o.company_id)=(t,c) AND o.id>after_id AND n BETWEEN 1 AND 100
 AND (t,c,a)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 ORDER BY o.id LIMIT n
$$;
ALTER FUNCTION finance.runtime_workspace_jobs(uuid,uuid,uuid,uuid,integer) OWNER TO finance_job_reader;
REVOKE ALL ON FUNCTION finance.runtime_workspace_jobs(uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_workspace_jobs(uuid,uuid,uuid,uuid,integer) TO finance_runtime;
