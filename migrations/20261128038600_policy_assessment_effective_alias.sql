-- Distinguish the event's original policy_id from the effective policy.
-- Forward repair: do not rewrite the applied migration or change authority.
CREATE OR REPLACE FUNCTION finance.assess_pending_policy_rechecks(t uuid,c uuid,n integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE count_rows integer; day date:=(statement_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF t IS NULL OR c IS NULL OR n IS NULL OR n NOT BETWEEN 1 AND 50
 OR NOT COALESCE(finance.worker_scope_allowed(t,c),false)
 THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('finance.policy.assess/v1/'||t::text||'/'||c::text,0))
 THEN RETURN 0; END IF;
 -- The complete assessment is one statement snapshot, pinned to the noticed
 -- revision and aggregate version. Any later edit requires a fresh preflight.
 WITH pending AS MATERIALIZED (
  SELECT i.* FROM finance.policy_recheck_item i
  WHERE (i.tenant_id,i.company_id)=(t,c) AND i.action='REEVALUATE_OPEN_REVISION'
  AND NOT EXISTS(SELECT 1 FROM finance.policy_recheck_assessment a WHERE
   (a.tenant_id,a.company_id,a.event_id,a.dossier_id)=(t,c,i.event_id,i.dossier_id))
  ORDER BY i.created_at,i.event_id,i.dossier_id LIMIT n
 ), material AS (
  SELECT i.*,ds.status AS live_state,ds.version AS live_version,dr.id AS live_revision,
   p.policy_count,p.policy_id AS effective_policy_id,p.policy_version,
   COALESCE(m.missing,ARRAY[]::text[]) AS missing
  FROM pending i
  JOIN finance.dossier ds ON (ds.tenant_id,ds.company_id,ds.id)=(t,c,i.dossier_id)
  JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(t,c,ds.id,ds.revision)
  LEFT JOIN LATERAL (
   SELECT count(*) AS policy_count,(array_agg(pv.id ORDER BY pv.id))[1] AS policy_id,
    (array_agg(pv.aggregate_version ORDER BY pv.id))[1] AS policy_version
   FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.dossier_kind)=(t,c,ds.kind)
   AND pv.state='PUBLISHED' AND pv.effective_from<=day AND day<pv.effective_until
  ) p ON true
  LEFT JOIN LATERAL (
   SELECT array_agg(ci.document_kind ORDER BY ci.document_kind) AS missing FROM finance.checklist_item ci
   WHERE p.policy_count=1 AND (ci.tenant_id,ci.company_id,ci.policy_id)=(t,c,p.policy_id) AND ci.mandatory
   AND NOT EXISTS(SELECT 1 FROM finance.upload_intent u JOIN finance.document_blob b
    ON (b.tenant_id,b.company_id,b.id)=(u.tenant_id,u.company_id,u.id)
    WHERE (u.tenant_id,u.company_id,u.dossier_id,u.revision_id,u.actor_id,u.document_kind)=(t,c,ds.id,dr.id,ds.owner_id,ci.document_kind)
    AND u.state='FINALIZED' AND b.generation=u.generation AND b.sha256_digest=u.declared_sha256 AND b.scan_state='CLEAN')
  ) m ON true
 )
 INSERT INTO finance.policy_recheck_assessment(tenant_id,company_id,event_id,dossier_id,revision_id,dossier_version,effective_policy,policy_version,business_day,outcome,missing_documents)
 SELECT t,c,x.event_id,x.dossier_id,x.revision_id,x.dossier_version,
 CASE WHEN x.policy_count=1 THEN x.effective_policy_id END,CASE WHEN x.policy_count=1 THEN x.policy_version END,day,
 CASE WHEN x.live_version<>x.dossier_version OR x.live_revision<>x.revision_id THEN 'STALE_REVISION'
 WHEN x.live_state NOT IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE') THEN 'RECONCILE_REQUIRED'
 WHEN x.policy_count=0 THEN 'NO_EFFECTIVE_POLICY'
 WHEN x.policy_count<>1 THEN 'POLICY_CONFLICT'
 WHEN cardinality(x.missing)>0 THEN 'REQUIREMENTS_INCOMPLETE'
 ELSE 'PREFLIGHT_REQUIRED' END,
 CASE WHEN x.live_version=x.dossier_version AND x.live_revision=x.revision_id AND x.policy_count=1
 AND x.live_state IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE') THEN x.missing ELSE ARRAY[]::text[] END
 FROM material x ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS count_rows=ROW_COUNT;
 RETURN count_rows;
END $$;
