-- Disposable worker-role integration, including stale fence and actual indexed source.
BEGIN;
INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000ff01','00000000-0000-0000-0000-0000000003e9','WAVE2-WORKER','PAYMENT');
INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000ff01','00000000-0000-0000-0000-00000000ff02','00000000-0000-0000-0000-0000000003e9',0);
INSERT INTO finance.check_run(tenant_id,company_id,id,dossier_id,revision_id,dossier_version,actor_id,policy_id,business_day,input_hash,blocked)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000ff03','00000000-0000-0000-0000-00000000ff01','00000000-0000-0000-0000-00000000ff02',0,'00000000-0000-0000-0000-0000000003e9','00000000-0000-0000-0000-000000002100','2035-06-01',decode(repeat('21',32),'hex'),true);
INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000ff04','00000000-0000-0000-0000-00000000ff04','00000000-0000-0000-0000-000000002100','POLICY_PUBLISHED');
INSERT INTO finance.job(tenant_id,company_id,id,state,attempts,fence,lease_until,leased_by)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000ff04','LEASED',1,1,clock_timestamp()+interval '2 minutes','00000000-0000-0000-0000-00000000ff05');
INSERT INTO finance.job_attempt(tenant_id,company_id,job_id,fence,worker_id,state,lease_until)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000ff04',1,'00000000-0000-0000-0000-00000000ff05','ACTIVE',clock_timestamp()+interval '2 minutes');
-- Synthetic approval fixture only, rolled back with the entire test.
INSERT INTO finance.knowledge_model_approval(tenant_id,company_id,model_digest,dimensions,approval_reference,enabled,approved_at,expires_at)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',decode(repeat('ac',32),'hex'),16,'TEST-ONLY',true,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour');
SET LOCAL SESSION AUTHORIZATION finance_job_test_login;
SET LOCAL ROLE finance_job_worker;
SELECT set_config('finance.tenant_id','00000000-0000-0000-0000-000000000001',true),set_config('finance.company_id','00000000-0000-0000-0000-00000000000a',true);
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 j uuid:='00000000-0000-0000-0000-00000000ff04'; w uuid:='00000000-0000-0000-0000-00000000ff05';
 p uuid:='00000000-0000-0000-0000-000000002100'; d uuid:='00000000-0000-0000-0000-00000000ff01';
BEGIN
 BEGIN
  PERFORM finance.complete_policy_event(t,c,j,2,w);
  RAISE EXCEPTION 'stale fence accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM finance.complete_policy_event(t,c,j,1,w);
 IF NOT EXISTS(SELECT 1 FROM finance.policy_lexical_chunk x WHERE (x.tenant_id,x.company_id,x.policy_id)=(t,c,p)
 AND x.excerpt='Synthetic waivable risk rule' AND finance.vector_dims(x.lexical_vector_v1)=256)
 OR NOT EXISTS(SELECT 1 FROM finance.policy_recheck_item x WHERE (x.tenant_id,x.company_id,x.event_id,x.dossier_id)=(t,c,j,d) AND x.action='REEVALUATE_OPEN_REVISION')
 OR NOT EXISTS(SELECT 1 FROM finance.job q WHERE (q.tenant_id,q.company_id,q.id,q.state)=(t,c,j,'SUCCEEDED'))
 OR NOT EXISTS(SELECT 1 FROM finance.inbox x WHERE (x.tenant_id,x.company_id,x.event_id,x.fence)=(t,c,j,1))
 OR NOT EXISTS(SELECT 1 FROM finance.dossier x WHERE (x.tenant_id,x.company_id,x.id,x.status,x.version)=(t,c,d,'DRAFT',0))
 THEN RAISE EXCEPTION 'atomic index, recheck item, receipt or dossier invariant failed'; END IF;
 BEGIN
  PERFORM finance.complete_policy_event(t,c,j,1,w);
  RAISE EXCEPTION 'completed job replay accepted';
 EXCEPTION WHEN serialization_failure THEN NULL; END;
END $$;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 processed integer;
BEGIN
 IF finance.backfill_policy_lexical_chunks(t,c,20) NOT BETWEEN 0 AND 20
 THEN RAISE EXCEPTION 'backfill batch exceeded'; END IF;
 BEGIN
  PERFORM finance.backfill_policy_lexical_chunks(t,'00000000-0000-0000-0000-00000000000b',20);
  RAISE EXCEPTION 'cross company backfill accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 processed:=finance.assess_pending_policy_rechecks(t,c,50);
 IF processed<1 THEN RAISE EXCEPTION 'automatic assessment not processed'; END IF;
 IF finance.assess_pending_policy_rechecks(t,c,50)<>0
 THEN RAISE EXCEPTION 'unexpected pending assessment replay'; END IF;
 BEGIN
  PERFORM finance.assess_pending_policy_rechecks(t,'00000000-0000-0000-0000-00000000000b',20);
  RAISE EXCEPTION 'cross-company assessment accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 p uuid:='00000000-0000-0000-0000-000000002100'; cl uuid:='00000000-0000-0000-0000-000000002101';
 m bytea:=decode(repeat('ac',32),'hex'); h bytea:=sha256(convert_to('Synthetic waivable risk rule','UTF8'));
 v finance.vector:=array_fill(1::real,ARRAY[16])::finance.vector; i uuid; next_row record;
BEGIN
 i:=finance.import_policy_semantic_vector(t,c,p,cl,0,m,h,v);
 IF i IS DISTINCT FROM finance.import_policy_semantic_vector(t,c,p,cl,0,m,h,v) THEN RAISE EXCEPTION 'semantic replay not idempotent'; END IF;
 BEGIN
  PERFORM finance.import_policy_semantic_vector(t,c,p,cl,0,m,decode(repeat('00',32),'hex'),v);
  RAISE EXCEPTION 'unbound semantic source accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM finance.import_policy_semantic_vector(t,c,p,cl,0,decode(repeat('bb',32),'hex'),h,v);
  RAISE EXCEPTION 'unapproved model accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM finance.import_policy_semantic_vector(t,c,p,cl,0,m,h,array_fill(2::real,ARRAY[16])::finance.vector);
  RAISE EXCEPTION 'changed embedding accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- The batch importer must preserve the exact individual-vector receipt.
 IF NOT EXISTS(SELECT 1 FROM finance.import_semantic_batch(t,c,m,jsonb_build_array(jsonb_build_object(
 'policy_id',p,'policy_version',(SELECT pv.aggregate_version FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,p)),
 'clause_id',cl,'ordinal',0,'excerpt_sha256',encode(h,'hex'),'embedding',to_jsonb(array_fill(1::real,ARRAY[16]))))) x WHERE x.chunk_id=i)
 THEN RAISE EXCEPTION 'batch replay receipt mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM finance.pending_semantic_chunks(t,c,m,p,50) x WHERE x.clause_id=cl AND x.ordinal=0)
 THEN RAISE EXCEPTION 'imported chunk remains pending'; END IF;
 BEGIN
  PERFORM finance.import_semantic_batch(t,c,m,jsonb_build_array(jsonb_build_object(
   'policy_id',p,'policy_version',-1,'clause_id',cl,'ordinal',0,'excerpt_sha256',encode(h,'hex'),'embedding',to_jsonb(array_fill(1::real,ARRAY[16])))));
  RAISE EXCEPTION 'invalid version accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 SELECT * INTO next_row FROM finance.next_policy_rule_preview(t,c);
 IF NOT FOUND THEN RAISE EXCEPTION 'missing automatic rule preview'; END IF;
 IF next_row.preview->>'status'<>'EVALUATED' THEN
  BEGIN
   PERFORM finance.complete_policy_rule_preview(t,c,next_row.event_id,next_row.dossier_id,next_row.preview,'[{}]'::jsonb);
   RAISE EXCEPTION 'skipped preview accepted a result';
  EXCEPTION WHEN check_violation THEN NULL; END;
  PERFORM finance.complete_policy_rule_preview(t,c,next_row.event_id,next_row.dossier_id,next_row.preview,'[]'::jsonb);
 END IF;
END $$;
RESET ROLE;
RESET SESSION AUTHORIZATION;
SELECT set_config('finance.actor_id','00000000-0000-0000-0000-0000000003e9',true);
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 a uuid:='00000000-0000-0000-0000-0000000003e9'; d uuid:='00000000-0000-0000-0000-00000000ff01';
BEGIN
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_owner_policy_recheck(t,c,a,d) x
 WHERE x.revision_id='00000000-0000-0000-0000-00000000ff02'::uuid
 AND x.dossier_version=0 AND x.current_state='DRAFT' AND x.action='REEVALUATE_OPEN_REVISION')
 THEN RAISE EXCEPTION 'owner notice missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_policy_assessment(t,c,a,d) x
 WHERE x.revision_id='00000000-0000-0000-0000-00000000ff02'::uuid AND x.dossier_version=0
 AND x.outcome IN ('NO_EFFECTIVE_POLICY','POLICY_CONFLICT','REQUIREMENTS_INCOMPLETE','PREFLIGHT_REQUIRED'))
 THEN RAISE EXCEPTION 'automatic owner assessment missing'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.dossier ds WHERE (ds.tenant_id,ds.company_id,ds.id,ds.status,ds.version)=(t,c,d,'DRAFT',0))
 THEN RAISE EXCEPTION 'automatic assessment mutated dossier'; END IF;
 BEGIN
  PERFORM finance.runtime_owner_policy_recheck(t,c,'00000000-0000-0000-0000-0000000003f1',d);
  RAISE EXCEPTION 'actor mismatch accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS: scoped worker, stale fence, local index, recheck inventory and atomic inbox receipt';
