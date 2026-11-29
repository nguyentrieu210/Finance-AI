-- E16/E17: publication-event processing with durable fenced completion.
-- Local lexical index only; no model provider or external data transfer.
CREATE TABLE finance.policy_lexical_chunk (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,policy_id uuid NOT NULL,clause_id uuid NOT NULL,
 ordinal integer NOT NULL CHECK(ordinal>=0 AND ordinal<128),
 source_start integer NOT NULL CHECK(source_start>=0),source_end integer NOT NULL CHECK(source_end>source_start),
 excerpt text NOT NULL CHECK(octet_length(excerpt) BETWEEN 1 AND 8192),
 search_document tsvector GENERATED ALWAYS AS (to_tsvector('pg_catalog.simple'::regconfig,excerpt)) STORED,
 PRIMARY KEY(tenant_id,company_id,policy_id,clause_id,ordinal),
 FOREIGN KEY(tenant_id,company_id,policy_id,clause_id) REFERENCES finance.policy_clause(tenant_id,company_id,policy_id,id)
);
CREATE INDEX policy_lexical_search ON finance.policy_lexical_chunk USING gin(search_document);
ALTER TABLE finance.policy_lexical_chunk ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_lexical_chunk FORCE ROW LEVEL SECURITY;
CREATE TRIGGER lexical_chunk_immutable BEFORE UPDATE OR DELETE ON finance.policy_lexical_chunk
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.policy_lexical_chunk TO finance_job_worker;
GRANT SELECT ON finance.policy_lexical_chunk TO finance_runtime;
GRANT SELECT ON finance.policy_version,finance.policy_clause TO finance_job_worker;
CREATE POLICY policy_index_worker_version ON finance.policy_version FOR SELECT TO finance_job_worker
 USING(finance.worker_scope_allowed(tenant_id,company_id) AND state IN ('PUBLISHED','RETIRED','REVOKED'));
CREATE POLICY policy_index_worker_clause ON finance.policy_clause FOR SELECT TO finance_job_worker
 USING(finance.worker_scope_allowed(tenant_id,company_id) AND EXISTS(
 SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id)=(policy_clause.tenant_id,policy_clause.company_id,policy_clause.policy_id) AND p.state='PUBLISHED'));
CREATE POLICY lexical_worker_read ON finance.policy_lexical_chunk FOR SELECT TO finance_job_worker
 USING(finance.worker_scope_allowed(tenant_id,company_id));
CREATE POLICY lexical_worker_insert ON finance.policy_lexical_chunk FOR INSERT TO finance_job_worker
 WITH CHECK(finance.worker_scope_allowed(tenant_id,company_id) AND EXISTS(
 SELECT 1 FROM finance.policy_version p JOIN finance.policy_clause cl ON (cl.tenant_id,cl.company_id,cl.policy_id)=(p.tenant_id,p.company_id,p.id)
 WHERE (p.tenant_id,p.company_id,p.id,cl.id)=(policy_lexical_chunk.tenant_id,policy_lexical_chunk.company_id,policy_lexical_chunk.policy_id,policy_lexical_chunk.clause_id)
 AND p.state='PUBLISHED' AND policy_lexical_chunk.source_end<=char_length(cl.excerpt)
 AND policy_lexical_chunk.excerpt=substring(cl.excerpt FROM policy_lexical_chunk.source_start+1 FOR policy_lexical_chunk.source_end-policy_lexical_chunk.source_start)));
CREATE POLICY lexical_requester_read ON finance.policy_lexical_chunk FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND EXISTS(
 SELECT 1 FROM finance.policy_clause cl WHERE (cl.tenant_id,cl.company_id,cl.policy_id,cl.id)=(policy_lexical_chunk.tenant_id,policy_lexical_chunk.company_id,policy_lexical_chunk.policy_id,policy_lexical_chunk.clause_id)
 ) AND EXISTS(SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id)=(policy_lexical_chunk.tenant_id,policy_lexical_chunk.company_id,policy_lexical_chunk.policy_id) AND p.state='PUBLISHED'));

-- A durable event receipt is separate from dossier state; it never asserts a recheck ran.
CREATE TABLE finance.policy_recheck_event (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,event_id uuid NOT NULL,policy_id uuid NOT NULL,
 event_type text NOT NULL CHECK(event_type IN ('POLICY_PUBLISHED','POLICY_RETIRED','POLICY_REVOKED')),
 observed_version bigint NOT NULL CHECK(observed_version>=1),
 observed_state text NOT NULL CHECK(observed_state IN ('PUBLISHED','RETIRED','REVOKED')),
 indexed_chunks integer NOT NULL CHECK(indexed_chunks>=0),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,event_id),
 FOREIGN KEY(tenant_id,company_id,event_id) REFERENCES finance.outbox(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,policy_id) REFERENCES finance.policy_version(tenant_id,company_id,id)
);
ALTER TABLE finance.policy_recheck_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_recheck_event FORCE ROW LEVEL SECURITY;
CREATE TRIGGER policy_recheck_event_immutable BEFORE UPDATE OR DELETE ON finance.policy_recheck_event
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.policy_recheck_event TO finance_job_worker;
CREATE POLICY policy_recheck_worker ON finance.policy_recheck_event TO finance_job_worker
 USING(finance.worker_scope_allowed(tenant_id,company_id))
 WITH CHECK(finance.worker_scope_allowed(tenant_id,company_id) AND EXISTS(
 SELECT 1 FROM finance.outbox o WHERE (o.tenant_id,o.company_id,o.id,o.resource_id,o.event_type)=(policy_recheck_event.tenant_id,policy_recheck_event.company_id,policy_recheck_event.event_id,policy_recheck_event.policy_id,policy_recheck_event.event_type)));

CREATE FUNCTION finance.complete_policy_event(t uuid,c uuid,j uuid,f bigint,w uuid)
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
 UPDATE finance.job SET state='SUCCEEDED',lease_until=NULL,leased_by=NULL WHERE (tenant_id,company_id,id,fence,leased_by)=(t,c,j,f,w)
 AND state='LEASED' AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'stale policy lease' USING ERRCODE='40001'; END IF;
 UPDATE finance.job_attempt SET state='SUCCEEDED',finished_at=clock_timestamp()
 WHERE (tenant_id,company_id,job_id,fence,worker_id)=(t,c,j,f,w) AND state='ACTIVE';
 IF NOT FOUND THEN RAISE EXCEPTION 'stale policy attempt' USING ERRCODE='40001'; END IF;
 INSERT INTO finance.inbox(tenant_id,company_id,event_id,fence) VALUES(t,c,j,f);
END $$;
REVOKE ALL ON FUNCTION finance.complete_policy_event(uuid,uuid,uuid,bigint,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.complete_policy_event(uuid,uuid,uuid,bigint,uuid) TO finance_job_worker;
