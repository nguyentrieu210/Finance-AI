-- Extend the actual READY -> export worker fixture, with no external payment call.
-- Everything is rolled back, and source text/observations are synthetic.
BEGIN;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='00000000-0000-0000-0000-00000000000a';
 d uuid:='00000000-0000-0000-0000-000000001800';
 owner_id uuid:='00000000-0000-0000-0000-0000000003e9';
 accountant uuid:='00000000-0000-0000-0000-000000005001';
 approver uuid:='00000000-0000-0000-0000-0000000003f1';
 maker uuid:='00000000-0000-0000-0000-0000000003f0';
 source_d uuid:='00000000-0000-0000-0000-000000001a00';
 source_rev uuid:='00000000-0000-0000-0000-000000001a01';
 rev uuid; snap uuid; pkg uuid; hold uuid; resource uuid; v bigint; review_id uuid:=gen_random_uuid();
 doc uuid:=gen_random_uuid(); j uuid:=gen_random_uuid(); ocr uuid:=gen_random_uuid(); ev uuid:=gen_random_uuid();
 source_ref uuid:=gen_random_uuid(); payment uuid; reversed_payment uuid; payload bytea; records jsonb;
 at_time timestamptz:=clock_timestamp()-interval '1 minute'; result record;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 SELECT ds.version INTO STRICT v FROM finance.dossier ds WHERE ds.id=d AND ds.status='EXPORTED';
 SELECT s.id,s.revision_id,s.reservation_id,p.id INTO STRICT snap,rev,hold,pkg
 FROM finance.dossier_snapshot s JOIN finance.package p ON (p.tenant_id,p.company_id,p.snapshot_id)=(s.tenant_id,s.company_id,s.id)
 WHERE s.dossier_id=d AND p.state='READY';
 SELECT l.resource_id INTO STRICT resource FROM finance.reservation_line l WHERE l.reservation_id=hold;
 PERFORM set_config('finance.actor_id',owner_id::text,true);
 v:=finance.integration_manual_handoff(t,c,d,v,owner_id,pkg,gen_random_uuid(),'W5-SYNTHETIC-RECEIPT',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
 INSERT INTO finance.review_assignment(tenant_id,company_id,dossier_id,revision_id,accountant_id,assigned_by)
 VALUES(t,c,d,rev,accountant,approver);
 PERFORM set_config('finance.actor_id',accountant::text,true);
 SELECT dossier_version_out INTO STRICT v FROM finance.workflow_begin_accounting_review(t,c,d,v,accountant,review_id,'Synthetic review',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
 v:=finance.workflow_decide_accounting_review(t,c,d,v,accountant,review_id,snap,'ACCEPTED',ARRAY[]::uuid[],'Synthetic independent accounting acceptance',gen_random_uuid(),gen_random_uuid());
 IF NOT EXISTS(SELECT 1 FROM finance.dossier ds WHERE ds.id=d AND ds.status='ACCEPTED' AND ds.version=v)
 OR EXISTS(SELECT 1 FROM finance.allocation_effect e WHERE e.reservation_id=hold)
 THEN RAISE EXCEPTION 'acceptance must not execute payment'; END IF;
 -- Source document and OCR evidence stand in for a synthetic authoritative ledger.
 PERFORM set_config('finance.actor_id',maker::text,true);
 payload:=convert_to('%PDF-1.4'||chr(10)||'Synthetic settlement ledger: reservation '||hold||'; observed 10 VND; reversal 2 VND','UTF8');
 INSERT INTO finance.upload_intent(tenant_id,company_id,id,dossier_id,revision_id,actor_id,filename,declared_bytes,declared_sha256,declared_mime,state,generation,document_kind)
 VALUES(t,c,doc,source_d,source_rev,maker,'w5-ledger.pdf',octet_length(payload),sha256(payload),'application/pdf','FINALIZED',1,'ADVANCE_SETTLEMENT');
 INSERT INTO finance.upload_grant(tenant_id,company_id,intent_id,generation,staging_key,issued_at,expires_at)
 VALUES(t,c,doc,1,'staging/'||doc||'/1',statement_timestamp(),statement_timestamp()+interval '5 minutes');
 INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes,scan_state,scan_engine,scan_engine_digest,scanned_at)
 VALUES(t,c,doc,1,octet_length(payload),sha256(payload),'application/pdf',payload,'CLEAN','CLAMAV',decode(repeat('44',32),'hex'),clock_timestamp());
 INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id) VALUES(t,c,doc,source_d,source_rev);
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES(t,c,j,j,doc,'SYNTHETIC_OCR_REQUESTED');
 INSERT INTO finance.job(tenant_id,company_id,id,state,attempts,fence) VALUES(t,c,j,'SUCCEEDED',1,1);
 INSERT INTO finance.job_attempt(tenant_id,company_id,job_id,fence,worker_id,state,lease_until,finished_at)
 VALUES(t,c,j,1,'00000000-0000-0000-0000-000000006001','SUCCEEDED',clock_timestamp(),clock_timestamp());
 INSERT INTO finance.ocr_run(tenant_id,company_id,id,document_id,revision_id,source_digest,generation,job_id,fence,engine,model_digest,config_digest,page_count,result_digest)
 VALUES(t,c,ocr,doc,source_rev,sha256(payload),1,j,1,'TESSERACT_SYNTHETIC',decode(repeat('45',32),'hex'),decode(repeat('46',32),'hex'),1,decode(repeat('47',32),'hex'));
 INSERT INTO finance.evidence(tenant_id,company_id,id,ocr_run_id,page,block_index,x0,y0,x1,y1,excerpt,confidence)
 VALUES(t,c,ev,ocr,1,0,1000,1000,500000,50000,convert_from(payload,'UTF8'),9900);
 records:=jsonb_build_array(
  jsonb_build_object('source_key','W5-CONSUME','currency','VND','amount','10','reservation_id',hold,'event_kind','CONSUME','reverses',NULL,'occurred_at',at_time,'evidence_ids',ARRAY[ev],'allocations',jsonb_build_object(resource::text,'10')),
  jsonb_build_object('source_key','W5-REVERSE','currency','VND','amount','2','reservation_id',hold,'event_kind','REVERSE','reverses','W5-CONSUME','occurred_at',at_time,'evidence_ids',ARRAY[ev],'allocations',jsonb_build_object(resource::text,'2')));
 PERFORM finance.runtime_create_reference_bound(t,c,maker,doc,'PAYMENT',at_time,'COMPLETE','w5-ledger-create',source_ref,gen_random_uuid(),gen_random_uuid(),clock_timestamp()+interval '1 hour',records);
 PERFORM set_config('finance.actor_id',approver::text,true);
 PERFORM finance.runtime_verify_reference(t,c,approver,source_ref,0,'Synthetic ledger independently reviewed',ARRAY[ev],'w5-ledger-verify',gen_random_uuid(),gen_random_uuid());
 SELECT p.id INTO STRICT payment FROM finance.payment_ref p WHERE p.snapshot_id=source_ref AND p.external_key='W5-CONSUME';
 SELECT p.id INTO STRICT reversed_payment FROM finance.payment_ref p WHERE p.snapshot_id=source_ref AND p.external_key='W5-REVERSE';
 BEGIN
  PERFORM finance.runtime_record_payment_observation(t,c,approver,d,v,reversed_payment,ARRAY[ev],'Reject reversal before original','w5-early-reverse',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'unobserved original reversal accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 SELECT * INTO STRICT result FROM finance.runtime_record_payment_observation(t,c,approver,d,v,payment,ARRAY[ev],'Synthetic observed ledger','w5-consume',gen_random_uuid(),gen_random_uuid());
 IF result.state<>'PAID' OR result.amount<>'10' THEN RAISE EXCEPTION 'observed amount mismatch'; END IF;
 SELECT * INTO STRICT result FROM finance.runtime_record_payment_observation(t,c,approver,d,v,payment,ARRAY[ev],'Synthetic observed ledger','w5-consume',gen_random_uuid(),gen_random_uuid());
 IF result.dossier_version<>v+1 THEN RAISE EXCEPTION 'observation replay changed version'; END IF;
 v:=result.dossier_version;
 BEGIN
  PERFORM finance.runtime_record_payment_observation(t,c,approver,d,v,payment,ARRAY[ev],'Duplicate event','w5-duplicate',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'duplicate observation accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 SELECT * INTO STRICT result FROM finance.runtime_record_payment_observation(t,c,approver,d,v,reversed_payment,ARRAY[ev],'Synthetic observed reversal','w5-reverse',gen_random_uuid(),gen_random_uuid());
 IF result.state<>'PARTIALLY_REVERSED' OR result.amount<>'8'
 OR (SELECT count(*) FROM finance.allocation_effect e WHERE e.reservation_id=hold)<>2
 OR (SELECT remaining FROM finance.reservation r WHERE r.id=hold)<>0
 OR (SELECT consumed FROM finance.financial_resource r WHERE r.id=resource)<>8
 THEN RAISE EXCEPTION 'observed settlement or reversal mismatch'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: actual exported settlement -> manual handoff -> independent acceptance -> source-bound observation/reversal (synthetic ledger)';
