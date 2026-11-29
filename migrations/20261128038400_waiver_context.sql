-- Narrow waiver-bound context; requester-only diagnostic RLS remains unchanged.
-- Only the owner/requester or an active independent finance approver can read
-- this projection. Do not grant the approver general check-run visibility.
CREATE FUNCTION finance.runtime_waiver_context(t uuid,c uuid,wid uuid)
RETURNS TABLE(revision bigint,dossier_version bigint,snapshot_id uuid,decision_current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT dr.number,d.version,s.id,
  (auth.approver AND w.requester_id<>finance.scope_actor() AND w.state='REQUESTED'
   AND dr.number=d.revision AND EXISTS(
    SELECT 1 FROM finance.check_run cr
    WHERE (cr.tenant_id,cr.company_id,cr.id,cr.dossier_id,cr.revision_id,cr.actor_id,cr.input_hash,cr.dossier_version)=
          (w.tenant_id,w.company_id,w.run_id,w.dossier_id,w.revision_id,w.requester_id,w.input_hash,d.version)
    AND NOT EXISTS(SELECT 1 FROM finance.check_run newer
      WHERE (newer.tenant_id,newer.company_id,newer.dossier_id,newer.revision_id,newer.dossier_version)=
            (cr.tenant_id,cr.company_id,cr.dossier_id,cr.revision_id,cr.dossier_version)
      AND (newer.created_at,newer.id)>(cr.created_at,cr.id))))
 FROM finance.waiver w
 JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id,d.owner_id)=(w.tenant_id,w.company_id,w.dossier_id,w.requester_id)
 JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.id,dr.dossier_id)=(w.tenant_id,w.company_id,w.revision_id,w.dossier_id)
 CROSS JOIN LATERAL (
  SELECT coalesce(bool_or(m.role='FINANCE_APPROVER'),false) AS approver,
         coalesce(bool_or(m.role='REQUESTER'),false) AS requester
  FROM finance.membership m
  WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,finance.scope_actor())
  AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())
 ) auth
 LEFT JOIN LATERAL (
  SELECT ss.id FROM finance.dossier_snapshot ss
  WHERE (ss.tenant_id,ss.company_id,ss.dossier_id,ss.revision_id)=(w.tenant_id,w.company_id,w.dossier_id,w.revision_id)
  ORDER BY ss.sealed_at DESC,ss.id DESC LIMIT 1
 ) s ON true
 WHERE (t,c)=(finance.scope_tenant(),finance.scope_company())
 AND (w.tenant_id,w.company_id,w.id)=(t,c,wid)
 AND ((auth.requester AND w.requester_id=finance.scope_actor()) OR auth.approver)
$$;
ALTER FUNCTION finance.runtime_waiver_context(uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_waiver_context(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_waiver_context(uuid,uuid,uuid) TO finance_runtime;
