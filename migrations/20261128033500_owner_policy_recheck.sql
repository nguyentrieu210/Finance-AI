-- Route a durable recheck notice through the existing owner-authorized preflight.
-- Never impersonate a requester, reopen sealed dossiers, or release financial holds.
GRANT SELECT ON finance.policy_recheck_item,finance.preflight_request TO finance_policy_governance;
CREATE POLICY policy_recheck_preflight_read ON finance.preflight_request FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE FUNCTION finance.runtime_owner_policy_recheck(t uuid,c uuid,a uuid,d uuid)
RETURNS TABLE(event_id uuid,revision_id uuid,dossier_version bigint,action text,current_state text,effective_policy uuid,can_run boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR d IS NULL OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='REQUESTER' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'requester required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT i.event_id,dr.id,ds.version,i.action,ds.status,p.id,
 (ds.status='DRAFT' AND i.action='REEVALUATE_OPEN_REVISION' AND p.id IS NOT NULL
 AND NOT EXISTS(SELECT 1 FROM finance.check_run cr WHERE (cr.tenant_id,cr.company_id,cr.dossier_id,cr.revision_id,cr.dossier_version,cr.policy_id)=(t,c,d,dr.id,ds.version,p.id)
 AND cr.created_at>=i.created_at))
 FROM finance.dossier ds JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(ds.tenant_id,ds.company_id,ds.id,ds.revision)
 JOIN finance.policy_recheck_item i ON (i.tenant_id,i.company_id,i.dossier_id,i.revision_id)=(t,c,d,dr.id)
 LEFT JOIN LATERAL (
 SELECT (array_agg(pv.id))[1] AS id FROM finance.policy_version pv
 WHERE (pv.tenant_id,pv.company_id,pv.dossier_kind)=(t,c,ds.kind) AND pv.state='PUBLISHED'
 AND pv.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date
 AND pv.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date HAVING count(*)=1
 ) p ON true
 WHERE (ds.tenant_id,ds.company_id,ds.id,ds.owner_id)=(t,c,d,a)
 ORDER BY i.created_at DESC,i.event_id DESC LIMIT 1;
END $$;
ALTER FUNCTION finance.runtime_owner_policy_recheck(uuid,uuid,uuid,uuid) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_owner_policy_recheck(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_owner_policy_recheck(uuid,uuid,uuid,uuid) TO finance_runtime;
-- The existing preflight endpoint rechecks owner, current version, DRAFT state,
-- effective policy and idempotency under locks. No new privileged mutation path.
