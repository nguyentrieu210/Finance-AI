
-- E02 membership administration candidate; intentionally starts without company membership.
INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000003ef',
'https://synthetic.invalid','membership-candidate');
-- Run after earlier revocation tests; restore synthetic requester only in disposable DB.
UPDATE finance.membership SET active=true, valid_until=NULL WHERE tenant_id='00000000-0000-0000-0000-000000000001' AND company_id='00000000-0000-0000-0000-00000000000a' AND actor_id='00000000-0000-0000-0000-0000000003e9' AND role='REQUESTER';
INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject) VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-0000000003ec','https://synthetic.invalid','second-requester');
INSERT INTO finance.membership(tenant_id,company_id,actor_id,role) VALUES ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-0000000003ec','REQUESTER');

-- CLEAN template sources for E20 API tests. Bytes are synthetic and remain inside disposable PostgreSQL.
INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001a00','00000000-0000-0000-0000-0000000003f0','SYN-TEMPLATE-SOURCE','PAYMENT');
INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001a00','00000000-0000-0000-0000-000000001a01',
'00000000-0000-0000-0000-0000000003f0',0);

DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='00000000-0000-0000-0000-00000000000a';
 d uuid:='00000000-0000-0000-0000-000000001a00';
 r uuid:='00000000-0000-0000-0000-000000001a01';
 a uuid:='00000000-0000-0000-0000-0000000003f0';
 doc uuid; payload bytea; mime text; name text; n integer:=0;
BEGIN
 FOREACH doc IN ARRAY ARRAY[
  '00000000-0000-0000-0000-000000001a02'::uuid,
  '00000000-0000-0000-0000-000000001a03'::uuid,
  '00000000-0000-0000-0000-000000001a04'::uuid
 ] LOOP
  n:=n+1;
  IF n=1 THEN payload:=convert_to('%PDF-1.4'||chr(10)||'synthetic template v1','UTF8');mime:='application/pdf';name:='template-v1.pdf';
  ELSIF n=2 THEN payload:=decode('504b0304','hex')||convert_to('vbaProject.bin synthetic macro','UTF8');mime:='application/vnd.openxmlformats-officedocument.wordprocessingml.document';name:='macro.docx';
  ELSE payload:=convert_to('%PDF-1.4'||chr(10)||'synthetic template v2','UTF8');mime:='application/pdf';name:='template-v2.pdf'; END IF;
  INSERT INTO finance.upload_intent(tenant_id,company_id,id,dossier_id,revision_id,actor_id,filename,
   declared_bytes,declared_sha256,declared_mime,state,generation,document_kind)
  VALUES(t,c,doc,d,r,a,name,octet_length(payload),sha256(payload),mime,'FINALIZED',1,'TEMPLATE_SOURCE');
  INSERT INTO finance.upload_grant(tenant_id,company_id,intent_id,generation,staging_key,issued_at,expires_at)
  VALUES(t,c,doc,1,'staging/'||doc::text||'/1',statement_timestamp(),statement_timestamp()+interval '5 minutes');
  INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes,
   scan_state,scan_engine,scan_engine_digest,scanned_at)
  VALUES(t,c,doc,1,octet_length(payload),sha256(payload),mime,payload,'CLEAN','CLAMAV',decode(repeat('ca',32),'hex'),clock_timestamp());
  INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id) VALUES(t,c,doc,d,r);
 END LOOP;
END $$;

-- E18 READY fixture: REVIEWABLE dossier with current PASS checks, published assets and active hold.
INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind,status,version,revision)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001800','00000000-0000-0000-0000-0000000003e9',
'SYN-READY','SETTLEMENT','REVIEWABLE',0,0);
INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001800','00000000-0000-0000-0000-000000001801',
'00000000-0000-0000-0000-0000000003e9',0);
-- Wave 1 READY fixture: source-bound advance, independently verified settlement.
DO $$
DECLARE
 t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 a uuid:='00000000-0000-0000-0000-0000000003e9'; maker uuid:='00000000-0000-0000-0000-0000000003f0'; checker uuid:='00000000-0000-0000-0000-0000000003f1';
 d uuid:='00000000-0000-0000-0000-000000001800'; rev uuid:='00000000-0000-0000-0000-000000001801'; pid uuid:='00000000-0000-0000-0000-000000001600';
 hold_id uuid:='00000000-0000-0000-0000-000000001805'; sid uuid:='00000000-0000-0000-0000-000000001820'; rid uuid:='00000000-0000-0000-0000-000000001821';
 doc uuid; j uuid; ocr uuid; ext uuid; ev uuid; src_doc uuid; src_ev uuid; payload bytea;
 owner_id uuid; dossier_id uuid; revision_id uuid; kind text; detail jsonb; material jsonb; facts jsonb; field record; i integer;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',a::text,true);
 FOR i IN 1..2 LOOP
  doc:=gen_random_uuid();j:=gen_random_uuid();ocr:=gen_random_uuid();ext:=gen_random_uuid();ev:=gen_random_uuid();
  IF i=1 THEN
   owner_id:=maker; dossier_id:='00000000-0000-0000-0000-000000001a00'; revision_id:='00000000-0000-0000-0000-000000001a01';
   kind:='ADVANCE_REQUEST';src_doc:=doc;src_ev:=ev;
   payload:=convert_to('%PDF-1.4'||chr(10)||'Synthetic advance ledger: SYN-ADVANCE, EMP-SYN, VND 100 issued','UTF8');
  ELSE
   owner_id:=a; dossier_id:=d;revision_id:=rev;kind:='ADVANCE_SETTLEMENT';
   payload:=convert_to('%PDF-1.4'||chr(10)||'Synthetic settlement: SYN-ADVANCE, EMP-SYN, VND 10 requested and applied, extra 0','UTF8');
  END IF;
  INSERT INTO finance.upload_intent(tenant_id,company_id,id,dossier_id,revision_id,actor_id,filename,declared_bytes,declared_sha256,declared_mime,state,generation,document_kind)
  VALUES(t,c,doc,dossier_id,revision_id,owner_id,'synthetic-wave1.pdf',octet_length(payload),sha256(payload),'application/pdf','FINALIZED',1,kind);
  INSERT INTO finance.upload_grant(tenant_id,company_id,intent_id,generation,staging_key,issued_at,expires_at)
  VALUES(t,c,doc,1,'staging/'||doc::text||'/1',statement_timestamp(),statement_timestamp()+interval '5 minutes');
  INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes,scan_state,scan_engine,scan_engine_digest,scanned_at)
  VALUES(t,c,doc,1,octet_length(payload),sha256(payload),'application/pdf',payload,'CLEAN','CLAMAV',decode(repeat('44',32),'hex'),clock_timestamp());
  INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id) VALUES(t,c,doc,dossier_id,revision_id);
  INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES(t,c,j,j,doc,'SYNTHETIC_OCR_REQUESTED');
  INSERT INTO finance.job(tenant_id,company_id,id,state,attempts,fence) VALUES(t,c,j,'SUCCEEDED',1,1);
  INSERT INTO finance.job_attempt(tenant_id,company_id,job_id,fence,worker_id,state,lease_until,finished_at)
  VALUES(t,c,j,1,'00000000-0000-0000-0000-000000006001','SUCCEEDED',clock_timestamp(),clock_timestamp());
  INSERT INTO finance.ocr_run(tenant_id,company_id,id,document_id,revision_id,source_digest,generation,job_id,fence,engine,model_digest,config_digest,page_count,result_digest)
  VALUES(t,c,ocr,doc,revision_id,sha256(payload),1,j,1,'TESSERACT_SYNTHETIC',decode(repeat('45',32),'hex'),decode(repeat('46',32),'hex'),1,decode(repeat('47',32),'hex'));
  INSERT INTO finance.evidence(tenant_id,company_id,id,ocr_run_id,page,block_index,x0,y0,x1,y1,excerpt,confidence)
  VALUES(t,c,ev,ocr,1,0,1000,1000,500000,50000,convert_from(payload,'UTF8'),9900);
  IF i=2 THEN
   INSERT INTO finance.extraction_run(tenant_id,company_id,id,ocr_run_id,schema_version) VALUES(t,c,ext,ocr,'local.rows.v2');
   FOR field IN SELECT * FROM (VALUES ('advance_settlement.applied','10'),('advance_settlement.requested','10'),('advance_settlement.extra','0'),('advance_settlement.currency','VND'),('advance_settlement.beneficiary_key','EMP-SYN'),('advance_settlement.allocations','{"SYN-ADVANCE":"10"}')) f(path,value) LOOP
    INSERT INTO finance.extracted_field(tenant_id,company_id,run_id,field_path,state,normalized_value,source_page,block_indexes)
    VALUES(t,c,ext,field.path,'CANDIDATE',field.value,1,ARRAY[0]);
    INSERT INTO finance.field_decision(tenant_id,company_id,id,run_id,field_path,dossier_id,revision_id,dossier_version,actor_id,disposition,normalized_value,reason,evidence_ids)
    VALUES(t,c,gen_random_uuid(),ext,field.path,d,rev,0,checker,'CONFIRMED_CANDIDATE',field.value,'Synthetic independently confirmed fixture',ARRAY[ev]);
   END LOOP;
  END IF;
 END LOOP;
 detail:=jsonb_build_object('beneficiary_key','EMP-SYN','purpose','Synthetic advance','issued_on',((clock_timestamp() AT TIME ZONE 'UTC')::date-1)::text,'due_date',((clock_timestamp() AT TIME ZONE 'UTC')::date+30)::text,'issued','100','settled','0','refunded','0');
 INSERT INTO finance.reference_snapshot(tenant_id,company_id,id,source_system,external_version,source_digest,as_of,fresh_until,maker_id,source_document_id,import_payload,import_evidence)
 SELECT t,c,sid,'MANUAL_API','ADVANCE:COMPLETE:READY-FIXTURE',b.sha256_digest,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 day',maker,src_doc,
 jsonb_build_array(jsonb_build_object('source_key','SYN-ADVANCE','currency','VND','cap','100','consumed','0','details',detail,'evidence_ids',jsonb_build_array(src_ev))),ARRAY[src_ev]
 FROM finance.document_blob b WHERE (b.tenant_id,b.company_id,b.id)=(t,c,src_doc);
 INSERT INTO finance.source_coverage(tenant_id,company_id,snapshot_id,resource_kind,complete,watermark) VALUES(t,c,sid,'ADVANCE',true,'READY-FIXTURE');
 INSERT INTO finance.financial_resource(tenant_id,company_id,id,currency,cap,consumed,coverage_complete,fresh_until,snapshot_id,resource_kind,source_key,reference_details)
 VALUES(t,c,rid,'VND',100,0,true,clock_timestamp()+interval '1 day',sid,'ADVANCE',jsonb_build_array('MANUAL_API','SYN-ADVANCE')::text,detail);
 UPDATE finance.reference_snapshot SET state='APPROVED',checker_id=checker WHERE id=sid;
 material:=finance.bound_finance_material(t,c,d,rev,pid,0,ARRAY[rid]);
 IF material IS NULL THEN RAISE EXCEPTION 'READY fixture has no verified bound material'; END IF;
 PERFORM finance.reserve_bound_material(t,c,hold_id,rev,material,ARRAY[rid]);
 UPDATE finance.reservation SET binding_policy_id=pid,binding_actor_id=checker,binding_key='synthetic-ready-hold',binding_request_hash=sha256('synthetic-ready-hold'::bytea),binding_material_hash=sha256(convert_to(material::text,'UTF8')),binding_version=0,binding_reason='Synthetic independently verified hold' WHERE id=hold_id;
 facts:=finance.runtime_verified_financial_facts(t,c,d,rev,pid,0);
 IF facts IS NULL OR jsonb_array_length(facts)=0 THEN RAISE EXCEPTION 'READY fixture has no verified financial facts'; END IF;
 INSERT INTO finance.check_run(tenant_id,company_id,id,dossier_id,revision_id,dossier_version,actor_id,policy_id,business_day,input_hash,blocked,financial_digest)
 VALUES(t,c,'00000000-0000-0000-0000-000000001802',d,rev,0,a,pid,(clock_timestamp() AT TIME ZONE 'UTC')::date,decode(repeat('18',32),'hex'),false,sha256(convert_to(facts::text,'UTF8')));
END $$;

INSERT INTO finance.check_result(tenant_id,company_id,run_id,rule_key,outcome,severity,detail_code)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001802','ready.synthetic','PASS','BLOCK','SYNTHETIC_PASS'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001802','ready.warning','FAIL','WARNING','SYNTHETIC_WARNING');
INSERT INTO finance.form_version(
 tenant_id,company_id,id,form_id,policy_id,name,version,state,schema_json,author_id,checker_id,published_at)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001803','00000000-0000-0000-0000-000000001803',
'00000000-0000-0000-0000-000000001600','Synthetic settlement form',1,'PUBLISHED',
'{"version":1,"fields":[{"key":"amount","type":"money","required":true,"required_when_visible":false,"visible_if":null,"options":null,"source_path":"settlement.amount","layout":{"row":0,"column":0,"width":12}}]}'::jsonb,
'00000000-0000-0000-0000-0000000003e8','00000000-0000-0000-0000-0000000003e9',clock_timestamp());
INSERT INTO finance.template_version(
 tenant_id,company_id,id,template_id,policy_id,name,version,state,format,source_digest,author_id,checker_id,published_at)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001804','00000000-0000-0000-0000-000000001804',
'00000000-0000-0000-0000-000000001600','Synthetic settlement package',1,'PUBLISHED','PDF',
decode(repeat('1a',32),'hex'),'00000000-0000-0000-0000-0000000003e8',
'00000000-0000-0000-0000-0000000003e9',clock_timestamp());
-- The legacy READY fixture predates mandatory immutable form pinning.
-- Bind the published form using the real helper before attempting READY.
BEGIN;
SELECT set_config('finance.tenant_id','00000000-0000-0000-0000-000000000001',true),
 set_config('finance.company_id','00000000-0000-0000-0000-00000000000a',true),
 set_config('finance.actor_id','00000000-0000-0000-0000-0000000003e9',true);
SELECT finance.ensure_revision_form_pin(
 '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
 '00000000-0000-0000-0000-000000001800','00000000-0000-0000-0000-000000001801',
 '00000000-0000-0000-0000-000000001600',(clock_timestamp() AT TIME ZONE 'UTC')::date,'FIRST_PREFLIGHT');
COMMIT;
-- Older successful check for the same revision must not authorize READY.
INSERT INTO finance.check_run(
 tenant_id,company_id,id,dossier_id,revision_id,dossier_version,actor_id,policy_id,business_day,input_hash,blocked,created_at)
SELECT tenant_id,company_id,'00000000-0000-0000-0000-000000001810',dossier_id,revision_id,
 dossier_version,actor_id,policy_id,business_day,input_hash,false,created_at-interval '1 second'
FROM finance.check_run WHERE id='00000000-0000-0000-0000-000000001802';
INSERT INTO finance.check_result(tenant_id,company_id,run_id,rule_key,outcome,severity,detail_code)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000001810','ready.synthetic','PASS','BLOCK','OLD_SYNTHETIC_PASS');

-- E23 manual bridge fixture. These packages are synthetic READY receipts used only by integration tests.
INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind,status,version,revision)
VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002300','00000000-0000-0000-0000-0000000003e9','SYN-HANDOFF','SETTLEMENT','EXPORTED',0,0),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002310','00000000-0000-0000-0000-0000000003e9','SYN-RECON','SETTLEMENT','HANDED_OFF',0,0);
INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002300','00000000-0000-0000-0000-000000002301','00000000-0000-0000-0000-0000000003e9',0),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002310','00000000-0000-0000-0000-000000002311','00000000-0000-0000-0000-0000000003e9',0);
INSERT INTO finance.dossier_snapshot(tenant_id,company_id,id,dossier_id,revision_id,policy_id,input_hash,canonical_manifest_hash,template_version_id) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002303','00000000-0000-0000-0000-000000002300','00000000-0000-0000-0000-000000002301','00000000-0000-0000-0000-000000001600',decode(repeat('23',32),'hex'),decode(repeat('24',32),'hex'),'00000000-0000-0000-0000-000000001804'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002313','00000000-0000-0000-0000-000000002310','00000000-0000-0000-0000-000000002311','00000000-0000-0000-0000-000000001600',decode(repeat('25',32),'hex'),decode(repeat('26',32),'hex'),'00000000-0000-0000-0000-000000001804');
INSERT INTO finance.package(tenant_id,company_id,id,snapshot_id,template_id,state,manifest_hash) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002304','00000000-0000-0000-0000-000000002303','00000000-0000-0000-0000-000000001804','READY',decode(repeat('27',32),'hex')),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002314','00000000-0000-0000-0000-000000002313','00000000-0000-0000-0000-000000001804','READY',decode(repeat('28',32),'hex'));
INSERT INTO finance.handoff(tenant_id,company_id,id,snapshot_id,package_id,channel,state,external_ref,evidence_ids)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002315','00000000-0000-0000-0000-000000002313','00000000-0000-0000-0000-000000002314','MANUAL','UNKNOWN','MANUAL-UNKNOWN-1',ARRAY[]::uuid[]);
INSERT INTO finance.reconciliation_case(tenant_id,company_id,id,handoff_id,state,reason,channel,evidence_ids)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000002316','00000000-0000-0000-0000-000000002315','OPEN','Manual acknowledgement requires authoritative reconciliation','DO',ARRAY[]::uuid[]);


-- E18 accountant review fixture. Criticality is explicitly complete with zero critical
-- fields for the published settlement policy (set in prototype_fixture.sql before guard freeze).
INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000005001',
'https://synthetic.invalid','review-accountant');
INSERT INTO finance.membership(tenant_id,company_id,actor_id,role)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000005001','ACCOUNTANT');
INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind,status,version,revision)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002320','00000000-0000-0000-0000-0000000003e9',
'SYN-ACCOUNTING-REVIEW','SETTLEMENT','HANDED_OFF',0,0);
INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002320','00000000-0000-0000-0000-000000002321',
'00000000-0000-0000-0000-0000000003e9',0);
INSERT INTO finance.review_assignment(tenant_id,company_id,dossier_id,revision_id,accountant_id,assigned_by)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002320','00000000-0000-0000-0000-000000002321',
'00000000-0000-0000-0000-000000005001','00000000-0000-0000-0000-0000000003f1');
INSERT INTO finance.check_run(
 tenant_id,company_id,id,dossier_id,revision_id,dossier_version,actor_id,policy_id,business_day,input_hash,blocked
) VALUES(
'00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002322','00000000-0000-0000-0000-000000002320',
'00000000-0000-0000-0000-000000002321',0,'00000000-0000-0000-0000-0000000003e9',
'00000000-0000-0000-0000-000000001600','2027-01-01',decode(repeat('32',32),'hex'),false);
INSERT INTO finance.check_result(tenant_id,company_id,run_id,rule_key,outcome,severity,detail_code)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002322','review.synthetic','PASS','BLOCK','SYNTHETIC_REVIEW_PASS');
INSERT INTO finance.dossier_snapshot(
 tenant_id,company_id,id,dossier_id,revision_id,policy_id,check_run_id,input_hash,
 canonical_manifest_hash,template_version_id
) VALUES(
'00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002323','00000000-0000-0000-0000-000000002320',
'00000000-0000-0000-0000-000000002321','00000000-0000-0000-0000-000000001600',
'00000000-0000-0000-0000-000000002322',decode(repeat('32',32),'hex'),decode(repeat('33',32),'hex'),
'00000000-0000-0000-0000-000000001804');
INSERT INTO finance.package(tenant_id,company_id,id,snapshot_id,template_id,state,manifest_hash)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002324','00000000-0000-0000-0000-000000002323',
'00000000-0000-0000-0000-000000001804','READY',decode(repeat('34',32),'hex'));
INSERT INTO finance.handoff(
 tenant_id,company_id,id,snapshot_id,package_id,channel,state,external_ref,evidence_ids
) VALUES(
'00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000002325','00000000-0000-0000-0000-000000002323',
'00000000-0000-0000-0000-000000002324','MANUAL','ACKNOWLEDGED','ACCOUNTING-ACK-1',ARRAY[]::uuid[]);

-- E21 assigned risk review evidence. Synthetic bytes only in disposable DB.
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='00000000-0000-0000-0000-00000000000a';
 d uuid:='00000000-0000-0000-0000-000000002320';
 r uuid:='00000000-0000-0000-0000-000000002321';
 a uuid:='00000000-0000-0000-0000-0000000003e9';
 doc uuid:='00000000-0000-0000-0000-000000002330';
 j uuid:='00000000-0000-0000-0000-000000002331';
 payload bytea:=convert_to('%PDF-1.4'||chr(10)||'synthetic risk evidence','UTF8');
BEGIN
 INSERT INTO finance.upload_intent(
  tenant_id,company_id,id,dossier_id,revision_id,actor_id,filename,declared_bytes,
  declared_sha256,declared_mime,state,generation,document_kind
 ) VALUES(t,c,doc,d,r,a,'risk-evidence.pdf',octet_length(payload),sha256(payload),
  'application/pdf','FINALIZED',1,'RISK_EVIDENCE');
 INSERT INTO finance.upload_grant(tenant_id,company_id,intent_id,generation,staging_key,issued_at,expires_at)
 VALUES(t,c,doc,1,'staging/'||doc::text||'/1',statement_timestamp(),statement_timestamp()+interval '5 minutes');
 INSERT INTO finance.document_blob(
  tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes,
  scan_state,scan_engine,scan_engine_digest,scanned_at
 ) VALUES(t,c,doc,1,octet_length(payload),sha256(payload),'application/pdf',payload,
  'CLEAN','CLAMAV',decode(repeat('44',32),'hex'),clock_timestamp());
 INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id)
 VALUES(t,c,doc,d,r);
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(t,c,j,j,doc,'SYNTHETIC_OCR_REQUESTED');
 INSERT INTO finance.job(tenant_id,company_id,id,state,attempts,fence)
 VALUES(t,c,j,'SUCCEEDED',1,1);
 INSERT INTO finance.job_attempt(
  tenant_id,company_id,job_id,fence,worker_id,state,lease_until,finished_at
 ) VALUES(t,c,j,1,'00000000-0000-0000-0000-000000006001','SUCCEEDED',clock_timestamp(),clock_timestamp());
 INSERT INTO finance.ocr_run(
  tenant_id,company_id,id,document_id,revision_id,source_digest,generation,job_id,fence,
  engine,model_digest,config_digest,page_count,result_digest
 ) VALUES(t,c,'00000000-0000-0000-0000-000000002332',doc,r,sha256(payload),1,j,1,
  'TESSERACT_SYNTHETIC',decode(repeat('45',32),'hex'),decode(repeat('46',32),'hex'),1,
  decode(repeat('47',32),'hex'));
 INSERT INTO finance.evidence(
  tenant_id,company_id,id,ocr_run_id,page,block_index,x0,y0,x1,y1,excerpt,confidence
 ) VALUES(t,c,'00000000-0000-0000-0000-000000002333',
  '00000000-0000-0000-0000-000000002332',1,0,1000,1000,500000,50000,
  'Synthetic bank account change evidence',9900);
 INSERT INTO finance.risk_signal(
  tenant_id,company_id,id,snapshot_id,code,severity,evidence_ids
 ) VALUES(t,c,'00000000-0000-0000-0000-000000002334',
  '00000000-0000-0000-0000-000000002323','VENDOR_BANK_CHANGE','WARNING',
  ARRAY['00000000-0000-0000-0000-000000002333'::uuid]);
END $$;

-- Explicit synthetic anonymized fixture, approved by independent fixture actors.
INSERT INTO finance.simulation_corpus(tenant_id,company_id,id,maker_id,checker_id,facts)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
'00000000-0000-0000-0000-000000007500','00000000-0000-0000-0000-0000000003f0',
'00000000-0000-0000-0000-0000000003f1',
'[{"invoice.total":{"value":"100","verified":true,"fresh":true,"evidence":["00000000-0000-0000-0000-000000007501"]}},{"invoice.total":{"value":"-1","verified":true,"fresh":true,"evidence":["00000000-0000-0000-0000-000000007502"]}},{}]'::jsonb);
