-- Event-driven, read-only reassessment of open revisions.
-- Separate from authorized preflight: never moves dossier state, accepts a
-- document, reserves/releases money, or impersonates its owner (D05 remains open).
CREATE TABLE finance.policy_recheck_assessment (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,event_id uuid NOT NULL,dossier_id uuid NOT NULL,
 revision_id uuid NOT NULL,dossier_version bigint NOT NULL,
 effective_policy uuid,policy_version bigint,business_day date NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('STALE_REVISION','RECONCILE_REQUIRED','NO_EFFECTIVE_POLICY','POLICY_CONFLICT','REQUIREMENTS_INCOMPLETE','PREFLIGHT_REQUIRED')),
 missing_documents text[] NOT NULL DEFAULT ARRAY[]::text[],
 assessed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,event_id,dossier_id),
 FOREIGN KEY(tenant_id,company_id,event_id,dossier_id) REFERENCES finance.policy_recheck_item(tenant_id,company_id,event_id,dossier_id),
 FOREIGN KEY(tenant_id,company_id,effective_policy) REFERENCES finance.policy_version(tenant_id,company_id,id),
 CHECK((effective_policy IS NULL)=(policy_version IS NULL)),
 CHECK(policy_version IS NULL OR policy_version>=1)
);
ALTER TABLE finance.policy_recheck_assessment ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_recheck_assessment FORCE ROW LEVEL SECURITY;
CREATE TRIGGER policy_recheck_assessment_immutable BEFORE UPDATE OR DELETE ON finance.policy_recheck_assessment
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.policy_recheck_assessment TO finance_workflow_writer;
GRANT SELECT ON finance.policy_recheck_item TO finance_workflow_writer;
CREATE POLICY recheck_assess_item_read ON finance.policy_recheck_item FOR SELECT TO finance_workflow_writer
 USING(finance.worker_scope_allowed(tenant_id,company_id));
CREATE POLICY recheck_assess_worker ON finance.policy_recheck_assessment TO finance_workflow_writer
 USING(finance.worker_scope_allowed(tenant_id,company_id))
 WITH CHECK(finance.worker_scope_allowed(tenant_id,company_id));
GRANT SELECT ON finance.policy_recheck_assessment TO finance_policy_governance;
CREATE POLICY recheck_assess_governance_read ON finance.policy_recheck_assessment FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE INDEX policy_recheck_assess_pending ON finance.policy_recheck_item(tenant_id,company_id,created_at,event_id,dossier_id)
 WHERE action='REEVALUATE_OPEN_REVISION';

CREATE FUNCTION finance.assess_pending_policy_rechecks(t uuid,c uuid,n integer)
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
   p.policy_count,p.policy_id,p.policy_version,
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
 CASE WHEN x.policy_count=1 THEN x.policy_id END,CASE WHEN x.policy_count=1 THEN x.policy_version END,day,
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
ALTER FUNCTION finance.assess_pending_policy_rechecks(uuid,uuid,integer) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.assess_pending_policy_rechecks(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.assess_pending_policy_rechecks(uuid,uuid,integer) TO finance_job_worker;

CREATE FUNCTION finance.runtime_policy_assessment(t uuid,c uuid,a uuid,d uuid)
RETURNS TABLE(event_id uuid,revision_id uuid,dossier_version bigint,effective_policy uuid,policy_version bigint,business_day text,outcome text,missing_documents text[],assessed_at text,still_current boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR d IS NULL OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='REQUESTER' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'requester required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT x.event_id,x.revision_id,x.dossier_version,x.effective_policy,x.policy_version,x.business_day::text,x.outcome,x.missing_documents,x.assessed_at::text,
 (ds.version=x.dossier_version AND dr.id=x.revision_id AND x.business_day=(statement_timestamp() AT TIME ZONE 'UTC')::date
 AND x.effective_policy IS NOT DISTINCT FROM p.policy_id AND x.policy_version IS NOT DISTINCT FROM p.policy_version
 AND p.policy_count<=1 AND x.outcome NOT IN ('STALE_REVISION','RECONCILE_REQUIRED','POLICY_CONFLICT'))
 FROM finance.policy_recheck_assessment x JOIN finance.dossier ds ON (ds.tenant_id,ds.company_id,ds.id)=(x.tenant_id,x.company_id,x.dossier_id)
 JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(ds.tenant_id,ds.company_id,ds.id,ds.revision)
 LEFT JOIN LATERAL (
  SELECT count(*) AS policy_count,CASE WHEN count(*)=1 THEN (array_agg(pv.id))[1] END AS policy_id,
   CASE WHEN count(*)=1 THEN (array_agg(pv.aggregate_version))[1] END AS policy_version
  FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.dossier_kind)=(t,c,ds.kind)
   AND pv.state='PUBLISHED' AND pv.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date
   AND pv.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date
 ) p ON true
 WHERE (x.tenant_id,x.company_id,x.dossier_id,ds.owner_id)=(t,c,d,a)
 ORDER BY x.assessed_at DESC,x.event_id DESC LIMIT 1;
END $$;
ALTER FUNCTION finance.runtime_policy_assessment(uuid,uuid,uuid,uuid) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_policy_assessment(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_policy_assessment(uuid,uuid,uuid,uuid) TO finance_runtime;
