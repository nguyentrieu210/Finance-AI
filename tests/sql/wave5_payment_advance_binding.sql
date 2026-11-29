-- PAYMENT and ADVANCE financial binding acceptance on a disposable migrated DB.
-- A fixture supplies OCR/field review records; actual
-- source import, independent approval, hold/release and rebind commands execute.
-- Isolated scope persists only in the disposable DB for real preflight worker claims.
BEGIN;
INSERT INTO finance.company(tenant_id,id,code,name)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000022','W5FLOW','Synthetic linked lifecycle');
INSERT INTO finance.worker_scope(login_name,tenant_id,company_id)
VALUES('finance_job_test_login','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000022');
DO $$
DECLARE
 t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-000000000022';
 a uuid:='00000000-0000-0000-0000-0000000003e9';
 maker uuid:='00000000-0000-0000-0000-0000000003f0';
 accountant uuid:='00000000-0000-0000-0000-000000005001';
 approver uuid:='00000000-0000-0000-0000-0000000003f1';
 source_d uuid:=gen_random_uuid();
 source_rev uuid:=gen_random_uuid();
 day date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
 at_time timestamptz:=clock_timestamp()-interval '1 minute';
 k text; prefix text; p uuid; d uuid; rev uuid; f uuid; tmpl uuid; cl uuid; rule uuid; run_id uuid; job_id uuid;
 doc uuid; j uuid; ocr uuid; ext uuid; ev uuid; payload bytea; doc_dossier uuid; doc_revision uuid; doc_owner uuid; doc_kind text;
 src_doc uuid; src_ev uuid; source_ref uuid; budget uuid; hold uuid;
 detail jsonb; records jsonb; gate jsonb; schema_def jsonb; facts jsonb; row_data record; receipt record; replay record;
 v bigint; i integer; key text; budget_key text;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 INSERT INTO finance.membership(tenant_id,company_id,actor_id,role) VALUES
 (t,c,a,'REQUESTER'),(t,c,maker,'POLICY_ADMIN'),(t,c,approver,'FINANCE_APPROVER'),(t,c,accountant,'ACCOUNTANT');
 INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind)
 VALUES(t,c,source_d,maker,'W5-SOURCE','PAYMENT');
 INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
 VALUES(t,c,source_d,source_rev,maker,0);
 FOREACH k IN ARRAY ARRAY['PAYMENT','ADVANCE'] LOOP
  prefix:=CASE WHEN k='PAYMENT' THEN 'payment_request' ELSE 'advance_request' END;
  budget_key:='W5-BUDGET-'||k;
  p:=gen_random_uuid();d:=gen_random_uuid();rev:=gen_random_uuid();f:=gen_random_uuid();tmpl:=gen_random_uuid();cl:=gen_random_uuid();rule:=gen_random_uuid();
  gate:=jsonb_build_object('clause_key','W5_CAP','amount_path',prefix||'.requested','currency_path',prefix||'.currency','resource_kinds',jsonb_build_array('BUDGET'),'resource_keys',jsonb_build_object('BUDGET','finance.budget_key'));
  schema_def:=jsonb_build_object('version',1,'fields',jsonb_build_array(jsonb_build_object('key','amount','type','money','required',true,'required_when_visible',false,'source_path',prefix||'.requested')));
  INSERT INTO finance.policy_version(tenant_id,company_id,id,dossier_kind,author_id,effective_from,effective_until,source_digest,finance_gate)
  VALUES(t,c,p,k,maker,day,day+1,sha256(convert_to(k,'UTF8')),gate);
  INSERT INTO finance.policy_clause(tenant_id,company_id,policy_id,id,clause_key,excerpt,source_digest,source_page)
  VALUES(t,c,p,cl,'W5_CAP','Verified request must not exceed verified budget',sha256(convert_to(k,'UTF8')),1);
  INSERT INTO finance.policy_critical_field(tenant_id,company_id,policy_id,clause_id,field_path)
  SELECT t,c,p,cl,x FROM unnest(ARRAY[prefix||'.requested',prefix||'.currency','finance.budget_key']) x;
  INSERT INTO finance.checklist_item(tenant_id,company_id,policy_id,id,clause_id,document_kind,mandatory)
  VALUES(t,c,p,gen_random_uuid(),cl,upper(prefix),true);
  INSERT INTO finance.rule_version(tenant_id,company_id,id,policy_id,clause_id,rule_key,version,severity,waivable,state,definition,author_id,checker_id,published_at)
  VALUES(t,c,rule,p,cl,('w5_budget_cap_'||lower(k)),1,'BLOCK',false,'PUBLISHED',
   jsonb_build_object('rule_id',('w5_budget_cap_'||lower(k)),'version',1,'severity','BLOCK','waivable',false,'clause_id',cl,
   'condition',jsonb_build_object('op','lte','args',jsonb_build_array(jsonb_build_object('ref','finance.requested'),jsonb_build_object('ref','budget.remaining')))),
   maker,approver,clock_timestamp());
  UPDATE finance.policy_version SET state='IN_REVIEW' WHERE id=p;
  UPDATE finance.policy_version SET state='PUBLISHED',checker_id=approver,published_at=clock_timestamp() WHERE id=p;
  INSERT INTO finance.form_version(tenant_id,company_id,id,form_id,policy_id,name,version,state,schema_json,author_id,checker_id,published_at)
  VALUES(t,c,f,f,p,'W5 form '||k,1,'PUBLISHED',schema_def,maker,approver,clock_timestamp());
  INSERT INTO finance.template_version(tenant_id,company_id,id,template_id,policy_id,name,version,state,format,source_digest,author_id,checker_id,published_at)
  VALUES(t,c,tmpl,tmpl,p,'W5 template '||k,1,'PUBLISHED','PDF',sha256(convert_to(k||' template','UTF8')),maker,approver,clock_timestamp());
  PERFORM set_config('finance.actor_id',a::text,true);
  INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind) VALUES(t,c,d,a,'W5-LINK-'||k,k);
  INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number) VALUES(t,c,d,rev,a,0);
  PERFORM finance.ensure_revision_form_pin(t,c,d,rev,p,day,'FIRST_PREFLIGHT');
  INSERT INTO finance.review_assignment(tenant_id,company_id,dossier_id,revision_id,accountant_id,assigned_by)
  VALUES(t,c,d,rev,accountant,approver);
  FOR i IN 1..2 LOOP
   doc:=gen_random_uuid();j:=gen_random_uuid();ocr:=gen_random_uuid();ext:=gen_random_uuid();ev:=gen_random_uuid();
   IF i=1 THEN
    doc_dossier:=source_d;doc_revision:=source_rev;doc_owner:=maker;doc_kind:='ADVANCE_REQUEST';
    src_doc:=doc;src_ev:=ev;
    payload:=convert_to('%PDF-1.4'||chr(10)||'Synthetic budget ledger '||budget_key||' approved 100; external 20; actual 30','UTF8');
   ELSE
    doc_dossier:=d;doc_revision:=rev;doc_owner:=a;doc_kind:=upper(prefix);
    payload:=convert_to('%PDF-1.4'||chr(10)||'Synthetic request '||budget_key||' requested 40 VND','UTF8');
   END IF;
   PERFORM set_config('finance.actor_id',doc_owner::text,true);
 INSERT INTO finance.upload_intent(tenant_id,company_id,id,dossier_id,revision_id,actor_id,filename,declared_bytes,declared_sha256,declared_mime,state,generation,document_kind)
 VALUES(t,c,doc,doc_dossier,doc_revision,doc_owner,'w5-finance.pdf',octet_length(payload),sha256(payload),'application/pdf','FINALIZED',1,doc_kind);
 INSERT INTO finance.upload_grant(tenant_id,company_id,intent_id,generation,staging_key,issued_at,expires_at)
 VALUES(t,c,doc,1,'staging/'||doc||'/1',statement_timestamp(),statement_timestamp()+interval '5 minutes');
 INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes,scan_state,scan_engine,scan_engine_digest,scanned_at)
 VALUES(t,c,doc,1,octet_length(payload),sha256(payload),'application/pdf',payload,'CLEAN','CLAMAV',decode(repeat('44',32),'hex'),clock_timestamp());
 INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id) VALUES(t,c,doc,doc_dossier,doc_revision);
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES(t,c,j,j,doc,'SYNTHETIC_OCR_REQUESTED');
 INSERT INTO finance.job(tenant_id,company_id,id,state,attempts,fence) VALUES(t,c,j,'SUCCEEDED',1,1);
 INSERT INTO finance.job_attempt(tenant_id,company_id,job_id,fence,worker_id,state,lease_until,finished_at)
 VALUES(t,c,j,1,'00000000-0000-0000-0000-000000006001','SUCCEEDED',clock_timestamp(),clock_timestamp());
 INSERT INTO finance.ocr_run(tenant_id,company_id,id,document_id,revision_id,source_digest,generation,job_id,fence,engine,model_digest,config_digest,page_count,result_digest)
 VALUES(t,c,ocr,doc,doc_revision,sha256(payload),1,j,1,'TESSERACT_SYNTHETIC',decode(repeat('45',32),'hex'),decode(repeat('46',32),'hex'),1,decode(repeat('47',32),'hex'));
 INSERT INTO finance.evidence(tenant_id,company_id,id,ocr_run_id,page,block_index,x0,y0,x1,y1,excerpt,confidence)
 VALUES(t,c,ev,ocr,1,0,1000,1000,500000,50000,convert_from(payload,'UTF8'),9900);

   IF i=2 THEN
    INSERT INTO finance.extraction_run(tenant_id,company_id,id,ocr_run_id,schema_version) VALUES(t,c,ext,ocr,'local.rows.v2');
    FOR row_data IN SELECT * FROM (VALUES (prefix||'.requested','40'),(prefix||'.currency','VND'),('finance.budget_key',budget_key)) z(path,value) LOOP
     INSERT INTO finance.extracted_field(tenant_id,company_id,run_id,field_path,state,normalized_value,source_page,block_indexes)
     VALUES(t,c,ext,row_data.path,'CANDIDATE',row_data.value,1,ARRAY[0]);
     INSERT INTO finance.field_decision(tenant_id,company_id,id,run_id,field_path,dossier_id,revision_id,dossier_version,actor_id,disposition,normalized_value,reason,evidence_ids)
     VALUES(t,c,gen_random_uuid(),ext,row_data.path,d,rev,0,accountant,'CONFIRMED_CANDIDATE',row_data.value,'Synthetic independent fixture',ARRAY[ev]);
    END LOOP;
   END IF;
  END LOOP;
  detail:=jsonb_build_object('cost_center','W5','account',k,'budget_version','1','period_start',(day-1)::text,'period_end',(day+1)::text,'approved_limit','100','external_unmatched_commitments','20','actual','30','disjoint_verified',true);
  records:=jsonb_build_array(jsonb_build_object('source_key',budget_key,'currency','VND','cap','80','consumed','30','details',detail,'evidence_ids',ARRAY[src_ev]));
  source_ref:=gen_random_uuid();
  PERFORM set_config('finance.actor_id',maker::text,true);
  PERFORM finance.runtime_create_reference_bound(t,c,maker,src_doc,'BUDGET',at_time,'COMPLETE','w5-budget-create-'||k,source_ref,gen_random_uuid(),gen_random_uuid(),clock_timestamp()+interval '1 hour',records);
  PERFORM set_config('finance.actor_id',approver::text,true);
  PERFORM finance.runtime_verify_reference(t,c,approver,source_ref,0,'Independent budget review',ARRAY[src_ev],'w5-budget-verify-'||k,gen_random_uuid(),gen_random_uuid());
  SELECT r.id INTO STRICT budget FROM finance.financial_resource r WHERE r.snapshot_id=source_ref AND r.resource_kind='BUDGET';
  hold:=gen_random_uuid();
  key:='w5-bind-'||k;
  SELECT * INTO STRICT receipt FROM finance.runtime_bind_reservation(t,c,approver,d,0,p,ARRAY[budget],'Hold verified budget',key,hold,gen_random_uuid(),gen_random_uuid());
  SELECT * INTO STRICT replay FROM finance.runtime_bind_reservation(t,c,approver,d,0,p,ARRAY[budget],'Hold verified budget',key,gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
  IF receipt.id<>hold OR receipt.dossier_version<>1 OR replay.id<>hold OR replay.dossier_version<>1
  OR NOT EXISTS(SELECT 1 FROM finance.reservation r WHERE r.id=hold AND r.amount=40 AND r.remaining=40 AND r.state='RESERVED')
  THEN RAISE EXCEPTION 'bound hold mismatch %',k; END IF;
  PERFORM set_config('finance.actor_id',a::text,true);
  facts:=finance.runtime_verified_financial_facts(t,c,d,rev,p,1);
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(facts) q WHERE q->>'path'='budget.remaining' AND (q->>'value')::numeric=50)
  OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(facts) q WHERE q->>'path'='finance.requested' AND (q->>'value')::numeric=40)
  THEN RAISE EXCEPTION 'verified budget facts mismatch %',k; END IF;
  BEGIN
   PERFORM finance.workflow_change_dossier(t,c,a,d,1,'dossier.cancel',gen_random_uuid(),'Attempt cancellation with active hold',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
   RAISE EXCEPTION 'active hold silently cancelled';
  EXCEPTION WHEN check_violation THEN NULL; END;
  PERFORM set_config('finance.actor_id',approver::text,true);
  SELECT * INTO STRICT receipt FROM finance.runtime_release_unsealed_reservation(t,c,approver,d,1,hold,'Release reviewed local hold','w5-release-'||k,gen_random_uuid(),gen_random_uuid());
  IF receipt.dossier_version<>2 OR NOT EXISTS(SELECT 1 FROM finance.reservation r WHERE r.id=hold AND r.state='RELEASED' AND r.remaining=0)
  OR (SELECT consumed FROM finance.financial_resource r WHERE r.id=budget)<>30 THEN RAISE EXCEPTION 'release altered actuals'; END IF;
  -- A new reviewed hold can be evaluated on the current revision.
  hold:=gen_random_uuid();
  SELECT * INTO STRICT receipt FROM finance.runtime_bind_reservation(t,c,approver,d,2,p,ARRAY[budget],'Rebind verified budget','w5-rebind-'||k,hold,gen_random_uuid(),gen_random_uuid());
  v:=receipt.dossier_version;
  PERFORM set_config('finance.actor_id',a::text,true);
  facts:=finance.runtime_verified_financial_facts(t,c,d,rev,p,v);
  IF finance.current_bound_reservation(t,c,d,rev,p,v) IS DISTINCT FROM hold
  THEN RAISE EXCEPTION 'current rebind unavailable'; END IF;
  run_id:=gen_random_uuid();job_id:=gen_random_uuid();
  PERFORM finance.runtime_request_preflight(t,c,a,d,v,p,run_id,job_id,gen_random_uuid(),'w5-preflight-'||k);
 END LOOP;
END $$;
COMMIT;
SELECT 'Prepared two real durable preflight jobs in isolated company W5FLOW';
