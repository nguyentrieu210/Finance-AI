-- Durable candidate inventory at event processing time; no state or balance mutation.
GRANT SELECT ON finance.dossier,finance.dossier_revision,finance.check_run,finance.dossier_snapshot TO finance_job_worker;
CREATE POLICY policy_event_worker_dossier ON finance.dossier FOR SELECT TO finance_job_worker USING(finance.worker_scope_allowed(tenant_id,company_id));
CREATE POLICY policy_event_worker_revision ON finance.dossier_revision FOR SELECT TO finance_job_worker USING(finance.worker_scope_allowed(tenant_id,company_id));
CREATE POLICY policy_event_worker_check ON finance.check_run FOR SELECT TO finance_job_worker USING(finance.worker_scope_allowed(tenant_id,company_id));
CREATE POLICY policy_event_worker_snapshot ON finance.dossier_snapshot FOR SELECT TO finance_job_worker USING(finance.worker_scope_allowed(tenant_id,company_id));
CREATE TABLE finance.policy_recheck_item (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,event_id uuid NOT NULL,policy_id uuid NOT NULL,
 dossier_id uuid NOT NULL,revision_id uuid NOT NULL,dossier_version bigint NOT NULL,dossier_state text NOT NULL,
 action text NOT NULL CHECK(action IN ('REEVALUATE_OPEN_REVISION','RECONCILE_AND_REVISE_SEALED','RECONCILE_EXTERNAL_HANDOFF','PRESERVE_TERMINAL_HISTORY')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,event_id,dossier_id),
 FOREIGN KEY(tenant_id,company_id,event_id) REFERENCES finance.policy_recheck_event(tenant_id,company_id,event_id),
 FOREIGN KEY(tenant_id,company_id,policy_id) REFERENCES finance.policy_version(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,dossier_id) REFERENCES finance.dossier(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,revision_id) REFERENCES finance.dossier_revision(tenant_id,company_id,id)
);
ALTER TABLE finance.policy_recheck_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_recheck_item FORCE ROW LEVEL SECURITY;
CREATE TRIGGER policy_recheck_item_immutable BEFORE UPDATE OR DELETE ON finance.policy_recheck_item
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.policy_recheck_item TO finance_job_worker;
CREATE POLICY policy_recheck_item_worker ON finance.policy_recheck_item TO finance_job_worker
 USING(finance.worker_scope_allowed(tenant_id,company_id))
 WITH CHECK(finance.worker_scope_allowed(tenant_id,company_id) AND EXISTS(
 SELECT 1 FROM finance.policy_recheck_event e WHERE (e.tenant_id,e.company_id,e.event_id,e.policy_id)=(policy_recheck_item.tenant_id,policy_recheck_item.company_id,policy_recheck_item.event_id,policy_recheck_item.policy_id)));
GRANT SELECT ON finance.policy_recheck_item,finance.policy_recheck_event TO finance_policy_governance;
CREATE POLICY policy_recheck_item_governance ON finance.policy_recheck_item FOR SELECT TO finance_policy_governance USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY policy_recheck_event_governance ON finance.policy_recheck_event FOR SELECT TO finance_policy_governance USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());

CREATE OR REPLACE FUNCTION finance.complete_policy_event(t uuid,c uuid,j uuid,f bigint,w uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE pid uuid; event_kind text; p finance.policy_version%ROWTYPE; chunks integer:=0;
BEGIN
 IF NOT COALESCE(finance.worker_scope_allowed(t,c),false) THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM finance.job q WHERE (q.tenant_id,q.company_id,q.id,q.fence,q.leased_by)=(t,c,j,f,w)
 AND q.state='LEASED' AND q.lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'stale policy job' USING ERRCODE='40001'; END IF;
 SELECT o.resource_id,o.event_type INTO pid,event_kind FROM finance.outbox o WHERE (o.tenant_id,o.company_id,o.id)=(t,c,j)
 AND o.event_type IN ('POLICY_PUBLISHED','POLICY_RETIRED','POLICY_REVOKED');
 IF NOT FOUND THEN RAISE EXCEPTION 'wrong policy event' USING ERRCODE='23514'; END IF;
 SELECT * INTO p FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,pid);
 IF NOT FOUND THEN RAISE EXCEPTION 'policy unavailable' USING ERRCODE='23514'; END IF;
 IF event_kind='POLICY_PUBLISHED' AND p.state='PUBLISHED' THEN
  INSERT INTO finance.policy_lexical_chunk(tenant_id,company_id,policy_id,clause_id,ordinal,source_start,source_end,excerpt)
  SELECT t,c,pid,cl.id,(g.start_char/1024),g.start_char,least(g.start_char+1024,char_length(cl.excerpt)),
   substring(cl.excerpt FROM g.start_char+1 FOR 1024)
  FROM finance.policy_clause cl CROSS JOIN LATERAL generate_series(0,char_length(cl.excerpt)-1,1024) AS g(start_char)
  WHERE (cl.tenant_id,cl.company_id,cl.policy_id)=(t,c,pid) AND btrim(substring(cl.excerpt FROM g.start_char+1 FOR 1024))<>''
  ON CONFLICT DO NOTHING;
  SELECT count(*)::integer INTO chunks FROM finance.policy_lexical_chunk x WHERE (x.tenant_id,x.company_id,x.policy_id)=(t,c,pid);
 END IF;
 INSERT INTO finance.policy_recheck_event(tenant_id,company_id,event_id,policy_id,event_type,observed_version,observed_state,indexed_chunks)
 VALUES(t,c,j,pid,event_kind,p.aggregate_version,p.state,chunks);
 INSERT INTO finance.policy_recheck_item(tenant_id,company_id,event_id,policy_id,dossier_id,revision_id,dossier_version,dossier_state,action)
 SELECT t,c,j,pid,d.id,dr.id,d.version,d.status,
 CASE WHEN d.status IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE') THEN 'REEVALUATE_OPEN_REVISION'
 WHEN d.status IN ('READY','EXPORTED','RETURNED') THEN 'RECONCILE_AND_REVISE_SEALED'
 WHEN d.status IN ('HANDED_OFF','ACCOUNTING_REVIEW') THEN 'RECONCILE_EXTERNAL_HANDOFF'
 ELSE 'PRESERVE_TERMINAL_HISTORY' END
 FROM finance.dossier d JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(d.tenant_id,d.company_id,d.id,d.revision)
 LEFT JOIN LATERAL (SELECT x.id,x.policy_id FROM finance.dossier_snapshot x WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id)=(t,c,d.id,dr.id)
 ORDER BY x.sealed_at DESC,x.id DESC LIMIT 1) s ON true
 LEFT JOIN LATERAL (SELECT x.policy_id FROM finance.check_run x WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id)=(t,c,d.id,dr.id)
 AND x.dossier_version<=d.version ORDER BY x.dossier_version DESC,x.created_at DESC,x.id DESC LIMIT 1) cr ON true
 WHERE (d.tenant_id,d.company_id)=(t,c) AND d.kind=p.dossier_kind
 AND ((s.id IS NOT NULL AND s.policy_id=pid) OR (s.id IS NULL AND cr.policy_id=pid)
 OR (event_kind='POLICY_PUBLISHED' AND p.state='PUBLISHED' AND d.status IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE')
 AND s.id IS NULL AND (cr.policy_id IS NULL OR p.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date AND p.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date)));
 UPDATE finance.job SET state='SUCCEEDED',lease_until=NULL,leased_by=NULL WHERE (tenant_id,company_id,id,fence,leased_by)=(t,c,j,f,w)
 AND state='LEASED' AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'stale policy lease' USING ERRCODE='40001'; END IF;
 UPDATE finance.job_attempt SET state='SUCCEEDED',finished_at=clock_timestamp()
 WHERE (tenant_id,company_id,job_id,fence,worker_id)=(t,c,j,f,w) AND state='ACTIVE';
 IF NOT FOUND THEN RAISE EXCEPTION 'stale policy attempt' USING ERRCODE='40001'; END IF;
 INSERT INTO finance.inbox(tenant_id,company_id,event_id,fence) VALUES(t,c,j,f);
END $$;

-- Scope-checked diagnostic report for the finance approver. Historical notices
-- are not proof of current state or completed checks.
CREATE FUNCTION finance.runtime_policy_recheck_queue(t uuid,c uuid,a uuid,pid uuid,n integer)
RETURNS TABLE(event_id uuid,dossier_id uuid,revision_id uuid,dossier_version bigint,dossier_state text,action text,event_type text,recorded_at text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR pid IS NULL OR n IS NULL OR n NOT BETWEEN 1 AND 100 OR NOT EXISTS(
 SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'recheck queue forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT i.event_id,i.dossier_id,i.revision_id,i.dossier_version,i.dossier_state,i.action,e.event_type,e.recorded_at::text
 FROM finance.policy_recheck_item i JOIN finance.policy_recheck_event e ON (e.tenant_id,e.company_id,e.event_id)=(i.tenant_id,i.company_id,i.event_id)
 WHERE (i.tenant_id,i.company_id,i.policy_id)=(t,c,pid)
 ORDER BY e.recorded_at DESC,i.event_id,i.dossier_id LIMIT n;
END $$;
ALTER FUNCTION finance.runtime_policy_recheck_queue(uuid,uuid,uuid,uuid,integer) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_policy_recheck_queue(uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_policy_recheck_queue(uuid,uuid,uuid,uuid,integer) TO finance_runtime;
