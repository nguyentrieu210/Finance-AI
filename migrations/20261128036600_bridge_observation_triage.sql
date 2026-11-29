-- E23 observation triage; an observation never updates a handoff, payment
-- or hold. Discrepancies create an OPEN reconciliation case for human review.
CREATE TABLE finance.bridge_observation_triage (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,event_id uuid NOT NULL,
 disposition text NOT NULL CHECK(disposition IN ('MATCHED','REVIEW_REQUIRED','SEQUENCE_GAP','TERMINAL_CONFLICT')),
 case_id uuid,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,event_id),
 FOREIGN KEY(tenant_id,company_id,event_id) REFERENCES finance.external_status(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,case_id) REFERENCES finance.reconciliation_case(tenant_id,company_id,id),
 CHECK((disposition='MATCHED')=(case_id IS NULL))
);
ALTER TABLE finance.bridge_observation_triage ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.bridge_observation_triage FORCE ROW LEVEL SECURITY;
CREATE TRIGGER bridge_triage_immutable BEFORE UPDATE OR DELETE ON finance.bridge_observation_triage
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.bridge_observation_triage TO finance_workflow_writer;
CREATE POLICY bridge_triage_worker ON finance.bridge_observation_triage TO finance_workflow_writer
 USING(finance.worker_scope_allowed(tenant_id,company_id))
 WITH CHECK(finance.worker_scope_allowed(tenant_id,company_id));
GRANT SELECT,INSERT ON finance.reconciliation_case TO finance_workflow_writer;
CREATE POLICY bridge_worker_reconciliation_insert ON finance.reconciliation_case FOR INSERT TO finance_workflow_writer
 WITH CHECK(finance.worker_scope_allowed(tenant_id,company_id) AND channel='DO' AND state='OPEN' AND assigned_actor IS NULL);
CREATE INDEX bridge_pending_observation_order ON finance.external_status(tenant_id,company_id,observed_at,id);
CREATE FUNCTION finance.runtime_triage_bridge_observations(t uuid,c uuid,n integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE item record; prior_seq bigint; terminal_conflict boolean; label text; case_ref uuid; processed integer:=0;
BEGIN
 IF (t,c) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company())
 OR NOT finance.worker_scope_allowed(t,c) OR n IS NULL OR n NOT BETWEEN 1 AND 32
 THEN RAISE EXCEPTION 'bridge worker scope' USING ERRCODE='42501'; END IF;
 -- Serialize company batches; source rows are immutable. No SKIP LOCKED
 -- requirement for a bounded sweep between job cycles.
 IF NOT pg_try_advisory_xact_lock(hashtextextended('finance.bridge.triage/v1/'||t||'/'||c,0)) THEN RETURN 0; END IF;
 FOR item IN
  SELECT e.id,e.handoff_id,e.sequence,e.state,hd.state AS local_state
  FROM finance.external_status e JOIN finance.handoff hd
   ON (hd.tenant_id,hd.company_id,hd.id)=(e.tenant_id,e.company_id,e.handoff_id)
  WHERE (e.tenant_id,e.company_id)=(t,c) AND e.independently_verified AND hd.channel='DO_API'
  AND NOT EXISTS(SELECT 1 FROM finance.bridge_observation_triage z WHERE (z.tenant_id,z.company_id,z.event_id)=(t,c,e.id))
  ORDER BY e.observed_at,e.handoff_id,e.sequence,e.id LIMIT n
 LOOP
  SELECT COALESCE(max(e.sequence),0),COALESCE(bool_or(e.state IN ('APPROVED','REJECTED') AND e.state<>item.state),false)
  INTO prior_seq,terminal_conflict FROM finance.external_status e
  WHERE (e.tenant_id,e.company_id,e.handoff_id)=(t,c,item.handoff_id) AND e.sequence<item.sequence AND e.independently_verified;
  label:=CASE WHEN terminal_conflict THEN 'TERMINAL_CONFLICT'
   WHEN item.sequence<>prior_seq+1 THEN 'SEQUENCE_GAP'
   WHEN item.state=item.local_state THEN 'MATCHED' ELSE 'REVIEW_REQUIRED' END;
  case_ref:=NULL;
  IF label<>'MATCHED' THEN
   -- Preserve existing unresolved cases, including escalated ones.
   SELECT q.id INTO case_ref FROM finance.reconciliation_case q
   WHERE (q.tenant_id,q.company_id,q.handoff_id)=(t,c,item.handoff_id)
    AND q.channel='DO' AND q.state<>'RESOLVED' ORDER BY q.created_at,q.id LIMIT 1;
   IF NOT FOUND THEN
    case_ref:=gen_random_uuid();
    INSERT INTO finance.reconciliation_case(tenant_id,company_id,id,handoff_id,state,reason,channel)
    VALUES(t,c,case_ref,item.handoff_id,'OPEN','External observation requires independent review: '||label,'DO');
   END IF;
  END IF;
  INSERT INTO finance.bridge_observation_triage(tenant_id,company_id,event_id,disposition,case_id)
  VALUES(t,c,item.id,label,case_ref);
  processed:=processed+1;
 END LOOP;
 RETURN processed;
END $$;
ALTER FUNCTION finance.runtime_triage_bridge_observations(uuid,uuid,integer) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_triage_bridge_observations(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_triage_bridge_observations(uuid,uuid,integer) TO finance_job_worker;
