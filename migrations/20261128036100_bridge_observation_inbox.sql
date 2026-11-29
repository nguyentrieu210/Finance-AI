-- E23 internal durable observation inbox. This does NOT update handoff,
-- release a reservation, infer payment, or authorize a provider. The
-- isolated worker must verify signature before calling this function.
GRANT SELECT,INSERT ON finance.external_status TO finance_workflow_writer;
CREATE POLICY bridge_observation_read ON finance.external_status FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND finance.worker_scope_allowed(tenant_id,company_id));
CREATE POLICY bridge_observation_insert ON finance.external_status FOR INSERT TO finance_workflow_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND finance.worker_scope_allowed(tenant_id,company_id) AND independently_verified);
CREATE FUNCTION finance.runtime_record_bridge_observation(t uuid,c uuid,h uuid,rev uuid,external_ref_id uuid,event_id uuid,seq bigint,observation text,digest bytea)
RETURNS text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior finance.external_status%ROWTYPE; last_seq bigint;
BEGIN
 IF t IS NULL OR c IS NULL OR h IS NULL OR rev IS NULL OR external_ref_id IS NULL OR event_id IS NULL
 OR seq IS NULL OR seq NOT BETWEEN 1 AND 9007199254740991
 OR observation IS NULL OR observation NOT IN ('ACKNOWLEDGED','APPROVED','REJECTED')
 OR digest IS NULL OR octet_length(digest)<>32
 OR (t,c) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company())
 OR NOT finance.worker_scope_allowed(t,c)
 THEN RAISE EXCEPTION 'invalid scoped bridge observation' USING ERRCODE='42501'; END IF;
 -- Pin to an existing DO_API handoff and its sealed revision, not an
 -- external reference supplied in isolation by the caller.
 IF NOT EXISTS(SELECT 1 FROM finance.handoff hd JOIN finance.dossier_snapshot s
  ON (s.tenant_id,s.company_id,s.id)=(hd.tenant_id,hd.company_id,hd.snapshot_id)
  WHERE (hd.tenant_id,hd.company_id,hd.id,s.revision_id)=(t,c,h,rev)
  AND hd.channel='DO_API' AND hd.external_ref=external_ref_id::text)
 THEN RAISE EXCEPTION 'handoff observation binding mismatch' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.bridge.observation/v1/'||t||'/'||c||'/'||h,0));
 SELECT x.* INTO prior FROM finance.external_status x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,event_id);
 IF FOUND THEN
  IF (prior.handoff_id,prior.sequence,prior.state,prior.source_digest,prior.independently_verified)
  IS DISTINCT FROM (h,seq,observation,digest,true)
  THEN RAISE EXCEPTION 'conflicting observation replay' USING ERRCODE='23514'; END IF;
  RETURN 'REPLAYED';
 END IF;
 SELECT max(x.sequence) INTO last_seq FROM finance.external_status x WHERE (x.tenant_id,x.company_id,x.handoff_id)=(t,c,h);
 IF seq<=COALESCE(last_seq,0) THEN RAISE EXCEPTION 'out-of-order external status' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.external_status(tenant_id,company_id,id,handoff_id,sequence,state,source_digest,independently_verified,observed_at)
 VALUES(t,c,event_id,h,seq,observation,digest,true,clock_timestamp());
 RETURN 'RECORDED';
END $$;
ALTER FUNCTION finance.runtime_record_bridge_observation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bytea) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_record_bridge_observation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_record_bridge_observation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bytea) TO finance_job_worker;
