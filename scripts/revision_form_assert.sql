-- Disposable PostgreSQL acceptance fixture; no production data.
BEGIN;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 a uuid:='00000000-0000-0000-0000-0000000003e9'; maker uuid:='00000000-0000-0000-0000-0000000003f0';
 checker uuid:='00000000-0000-0000-0000-0000000003f1';
 d uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); f uuid:=gen_random_uuid();
 day date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
 definition jsonb:='{"version":1,"fields":[{"key":"purpose","type":"text","required":true,"required_when_visible":false}]}'::jsonb;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',a::text,true);
 INSERT INTO finance.policy_version(tenant_id,company_id,id,dossier_kind,author_id,effective_from,effective_until,source_digest)
 VALUES(t,c,p,'ADVANCE',maker,day,day+1,decode(repeat('e1',32),'hex'));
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
 UPDATE finance.policy_version SET state='RETIRED' WHERE id=p;
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_revision_form(t,c,a,d,r) x WHERE x.form_version_id=f AND NOT x.policy_current AND x.schema=definition)
 THEN RAISE EXCEPTION 'old revision schema lost after policy retirement'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: immutable revision form, policy mismatch, owner scope and historical read';
