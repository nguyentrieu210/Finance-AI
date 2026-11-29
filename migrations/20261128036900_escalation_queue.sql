-- E21 minimum-disclosure escalation queue. Only independent finance approvers.
CREATE FUNCTION finance.runtime_escalation_queue(t uuid,c uuid,a uuid,after_id uuid,n integer)
RETURNS TABLE(id uuid,code text,severity text,evidence_ids uuid[],reviewed boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT s.id,s.code,s.severity,rd.evidence_ids,z.id IS NOT NULL
 FROM finance.risk_signal s
 JOIN finance.risk_decision rd ON (rd.tenant_id,rd.company_id,rd.signal_id)=(s.tenant_id,s.company_id,s.id)
 JOIN finance.dossier_snapshot ds ON (ds.tenant_id,ds.company_id,ds.id)=(s.tenant_id,s.company_id,s.snapshot_id)
 JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id)=(ds.tenant_id,ds.company_id,ds.dossier_id)
 LEFT JOIN finance.risk_escalation_review z ON (z.tenant_id,z.company_id,z.signal_id)=(s.tenant_id,s.company_id,s.id)
 WHERE (s.tenant_id,s.company_id)=(t,c)
 AND (t,c,a)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 AND a<>d.owner_id AND a<>rd.actor_id AND rd.resolution='ESCALATED'
 AND n BETWEEN 1 AND 100 AND (after_id IS NULL OR s.id>after_id)
 ORDER BY s.id LIMIT CASE WHEN n BETWEEN 1 AND 100 THEN n ELSE 0 END
$$;
ALTER FUNCTION finance.runtime_escalation_queue(uuid,uuid,uuid,uuid,integer) OWNER TO finance_risk_writer;
REVOKE ALL ON FUNCTION finance.runtime_escalation_queue(uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_escalation_queue(uuid,uuid,uuid,uuid,integer) TO finance_runtime;
