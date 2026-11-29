-- E24: explicit, bounded review work intervals. A recorded interval is
-- a self-declared work session, not proof of continuous human attention.
CREATE TABLE finance.review_work_interval (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, id uuid NOT NULL,
 review_id uuid NOT NULL, actor_id uuid NOT NULL,
 started_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,review_id) REFERENCES finance.accounting_review(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(expires_at=started_at+interval '15 minutes')
);
CREATE TABLE finance.review_work_stop (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,interval_id uuid NOT NULL,
 stopped_at timestamptz NOT NULL, seconds integer,
 PRIMARY KEY(tenant_id,company_id,interval_id),
 FOREIGN KEY(tenant_id,company_id,interval_id) REFERENCES finance.review_work_interval(tenant_id,company_id,id),
 CHECK(seconds IS NULL OR seconds BETWEEN 0 AND 900)
);
ALTER TABLE finance.review_work_interval ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.review_work_interval FORCE ROW LEVEL SECURITY;
ALTER TABLE finance.review_work_stop ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.review_work_stop FORCE ROW LEVEL SECURITY;
CREATE TRIGGER review_work_interval_immutable BEFORE UPDATE OR DELETE ON finance.review_work_interval
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
CREATE TRIGGER review_work_stop_immutable BEFORE UPDATE OR DELETE ON finance.review_work_stop
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.review_work_interval,finance.review_work_stop TO finance_workflow_writer;
CREATE POLICY review_work_interval_scope ON finance.review_work_interval TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor());
CREATE POLICY review_work_stop_scope ON finance.review_work_stop TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE INDEX review_work_actor_interval ON finance.review_work_interval(tenant_id,company_id,actor_id,expires_at);
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action IN (%L,%L))',expr,'REVIEW_WORK_STARTED','REVIEW_WORK_STOPPED');
END $$;
CREATE POLICY workflow_review_work_audit ON finance.audit_event FOR INSERT TO finance_workflow_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND action IN ('REVIEW_WORK_STARTED','REVIEW_WORK_STOPPED'));
CREATE FUNCTION finance.runtime_review_work(t uuid,c uuid,a uuid,rid uuid,sid uuid,op text,cmd uuid,corr uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r finance.accounting_review%ROWTYPE; w finance.review_work_interval%ROWTYPE; z finance.review_work_stop%ROWTYPE;
 ts timestamptz; elapsed integer;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR rid IS NULL OR sid IS NULL OR cmd IS NULL OR corr IS NULL
 OR op IS NULL OR op NOT IN ('START','STOP') OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='ACCOUNTANT' AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'review work forbidden' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.review.work/v1/'||t||'/'||c||'/'||a,0));
 SELECT x.* INTO r FROM finance.accounting_review x WHERE (x.tenant_id,x.company_id,x.id,x.reviewer_id)=(t,c,rid,a) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'review work forbidden' USING ERRCODE='42501'; END IF;
 ts:=clock_timestamp();
 SELECT x.* INTO w FROM finance.review_work_interval x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,sid);
 IF FOUND THEN
  IF (w.review_id,w.actor_id) IS DISTINCT FROM (rid,a) THEN RAISE EXCEPTION 'interval conflict' USING ERRCODE='23514'; END IF;
  SELECT x.* INTO z FROM finance.review_work_stop x WHERE (x.tenant_id,x.company_id,x.interval_id)=(t,c,sid);
  IF op='STOP' AND NOT FOUND THEN
   -- An expired interval is never counted as 15 minutes of work.
   elapsed:=CASE WHEN ts<=w.expires_at AND ts>=w.started_at
    THEN greatest(0,floor(extract(epoch FROM least(ts,coalesce(r.decided_at,ts))-w.started_at))::integer) ELSE NULL END;
   INSERT INTO finance.review_work_stop(tenant_id,company_id,interval_id,stopped_at,seconds) VALUES(t,c,sid,ts,elapsed) RETURNING * INTO z;
   INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
   VALUES(t,c,cmd,a,cmd,corr,rid,'REVIEW_WORK_STOPPED');
  END IF;
 ELSE
  IF op<>'START' OR r.state<>'PENDING' OR NOT EXISTS(
   SELECT 1 FROM finance.dossier d JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(d.tenant_id,d.company_id,d.id,d.revision)
   JOIN finance.review_assignment ra ON (ra.tenant_id,ra.company_id,ra.dossier_id,ra.revision_id)=(dr.tenant_id,dr.company_id,dr.dossier_id,dr.id)
   JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.dossier_id,s.revision_id)=(dr.tenant_id,dr.company_id,dr.dossier_id,dr.id)
   WHERE (d.tenant_id,d.company_id,d.id)=(t,c,r.dossier_id) AND d.status='ACCOUNTING_REVIEW' AND ra.accountant_id=a AND s.id=r.snapshot_id AND d.owner_id<>a)
  OR EXISTS(SELECT 1 FROM finance.review_work_interval x WHERE (x.tenant_id,x.company_id,x.actor_id)=(t,c,a) AND x.expires_at>ts
   AND NOT EXISTS(SELECT 1 FROM finance.review_work_stop y WHERE (y.tenant_id,y.company_id,y.interval_id)=(t,c,x.id)))
  THEN RAISE EXCEPTION 'review not pending or another interval open' USING ERRCODE='23514'; END IF;
  INSERT INTO finance.review_work_interval(tenant_id,company_id,id,review_id,actor_id,started_at,expires_at)
  VALUES(t,c,sid,rid,a,ts,ts+interval '15 minutes') RETURNING * INTO w;
  INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
  VALUES(t,c,cmd,a,cmd,corr,rid,'REVIEW_WORK_STARTED');
 END IF;
 RETURN jsonb_build_object('id',w.id,'review_id',w.review_id,'expires_at',w.expires_at,
  'state',CASE WHEN z.interval_id IS NOT NULL THEN 'STOPPED' WHEN w.expires_at<=ts THEN 'EXPIRED' ELSE 'STARTED' END,
  'seconds',z.seconds);
END $$;
ALTER FUNCTION finance.runtime_review_work(uuid,uuid,uuid,uuid,uuid,text,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_review_work(uuid,uuid,uuid,uuid,uuid,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_review_work(uuid,uuid,uuid,uuid,uuid,text,uuid,uuid) TO finance_runtime;
