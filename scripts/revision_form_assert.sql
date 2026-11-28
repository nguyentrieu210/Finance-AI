-- Disposable PostgreSQL acceptance fixture; no production data.
BEGIN;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 a uuid:='00000000-0000-0000-0000-0000000003e9'; maker uuid:='00000000-0000-0000-0000-0000000003f0';
 checker uuid:='00000000-0000-0000-0000-0000000003f1';
 d uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); f uuid:=gen_random_uuid();
 day date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
 cl uuid:=gen_random_uuid();
 receipt record; replay record; schema_digest bytea; cmd uuid:=gen_random_uuid();
 definition jsonb:='{"version":1,"fields":[{"key":"purpose","type":"text","required":true,"required_when_visible":false}]}'::jsonb;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',a::text,true);
 INSERT INTO finance.policy_version(tenant_id,company_id,id,dossier_kind,author_id,effective_from,effective_until,source_digest)
 VALUES(t,c,p,'ADVANCE',maker,day,day+1,decode(repeat('e1',32),'hex'));
 INSERT INTO finance.policy_clause(tenant_id,company_id,policy_id,id,clause_key,excerpt,source_digest,source_page)
 VALUES(t,c,p,cl,'W3_FORM','Synthetic revision form clause',decode(repeat('e1',32),'hex'),1);
 INSERT INTO finance.checklist_item(tenant_id,company_id,policy_id,id,clause_id,document_kind,mandatory)
 VALUES(t,c,p,gen_random_uuid(),cl,'INVOICE',true);
 INSERT INTO finance.form_version(tenant_id,company_id,id,form_id,policy_id,name,version,state,schema_json,author_id)
 VALUES(t,c,f,gen_random_uuid(),p,'Wave3 pin fixture',1,'DRAFT',definition,maker);
 UPDATE finance.policy_version SET state='IN_REVIEW' WHERE id=p;
 UPDATE finance.policy_version SET state='PUBLISHED',checker_id=checker,published_at=clock_timestamp() WHERE id=p;
 INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind) VALUES(t,c,d,a,'W3-PIN-'||d::text,'ADVANCE');
 INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number) VALUES(t,c,d,r,a,0);
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_revision_form(t,c,a,d,r) x WHERE x.form_version_id=f AND x.origin='REVISION_CREATED' AND x.policy_current AND x.schema=definition)
 THEN RAISE EXCEPTION 'new revision not pinned'; END IF;
 BEGIN
  UPDATE finance.revision_form_pin SET origin='FIRST_PREFLIGHT' WHERE (tenant_id,company_id,revision_id)=(t,c,r);
  RAISE EXCEPTION 'revision pin mutation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM finance.ensure_revision_form_pin(t,c,d,r,gen_random_uuid(),day,'FIRST_PREFLIGHT');
  RAISE EXCEPTION 'different policy accepted on pinned revision';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM finance.runtime_revision_form(t,c,checker,d,r);
  RAISE EXCEPTION 'cross actor pin read accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 schema_digest:=sha256(convert_to(definition::text,'UTF8'));
 SELECT * INTO receipt FROM finance.runtime_save_revision_form(t,c,a,d,r,0,schema_digest,'{"purpose":"Synthetic procurement"}','wave3-fixture',cmd,gen_random_uuid());
 IF receipt.id<>cmd OR receipt.dossier_version<>1 OR receipt.values_json->>'purpose'<>'Synthetic procurement'
 THEN RAISE EXCEPTION 'missing form save receipt'; END IF;
 SELECT * INTO replay FROM finance.runtime_save_revision_form(t,c,a,d,r,0,schema_digest,'{"purpose":"Synthetic procurement"}','wave3-fixture',gen_random_uuid(),gen_random_uuid());
 IF replay.id<>receipt.id OR replay.values_hash<>receipt.values_hash
 OR (SELECT version FROM finance.dossier WHERE (tenant_id,company_id,id)=(t,c,d))<>1
 THEN RAISE EXCEPTION 'non-idempotent form save'; END IF;
 BEGIN
  PERFORM finance.runtime_save_revision_form(t,c,a,d,r,0,schema_digest,'{"purpose":"different"}','wave3-fixture',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'altered replay accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM finance.runtime_save_revision_form(t,c,a,d,r,1,schema_digest,'{"purpose":123}','wave3-invalid-type',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'invalid typed value accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM finance.runtime_save_revision_form(t,c,a,d,r,1,schema_digest,'{"purpose":"valid","unknown":"extra"}','wave3-unknown-key',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'unknown value accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_revision_values(t,c,a,d,r) x WHERE x.id=cmd AND x.values_json=receipt.values_json)
 THEN RAISE EXCEPTION 'saved values missing'; END IF;
 BEGIN
  UPDATE finance.revision_form_value SET values_json='{}' WHERE id=cmd;
  RAISE EXCEPTION 'form value mutation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 UPDATE finance.policy_version SET state='RETIRED' WHERE id=p;
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_revision_form(t,c,a,d,r) x WHERE x.form_version_id=f AND NOT x.policy_current AND x.schema=definition)
 THEN RAISE EXCEPTION 'old revision schema lost after policy retirement'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_revision_values(t,c,a,d,r) x WHERE x.id=cmd) THEN RAISE EXCEPTION 'historical form values lost'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: immutable revision form, policy mismatch, owner scope and historical read';
