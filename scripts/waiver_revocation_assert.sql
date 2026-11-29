-- Disposable PostgreSQL fixture. Verify live waiver predicate, independent
-- authority, exact replay, scope and preservation of original FAIL/approval.
BEGIN;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 requester uuid:='00000000-0000-0000-0000-0000000003e9'; maker uuid:='00000000-0000-0000-0000-0000000003f0';
 approver uuid:='00000000-0000-0000-0000-0000000003f1';
 d uuid:=gen_random_uuid(); rev uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid();
 rule_id uuid:=gen_random_uuid(); run_id uuid:=gen_random_uuid(); result_id uuid:=gen_random_uuid(); wid uuid:=gen_random_uuid();
 cmd uuid:=gen_random_uuid(); receipt uuid; day date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
 h bytea:=decode(repeat('ab',32),'hex'); k text:='wave3_revocation'; a_hash bytea;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',requester::text,true);
 INSERT INTO finance.policy_version(tenant_id,company_id,id,dossier_kind,author_id,effective_from,effective_until,source_digest)
 VALUES(t,c,p,'ADVANCE',maker,day,day+1,h);
 INSERT INTO finance.policy_clause(tenant_id,company_id,policy_id,id,clause_key,excerpt,source_digest,source_page)
 VALUES(t,c,p,cl,'W3_REVOKE','Synthetic exception test',h,1);
 INSERT INTO finance.checklist_item(tenant_id,company_id,policy_id,id,clause_id,document_kind,mandatory)
 VALUES(t,c,p,gen_random_uuid(),cl,'INVOICE',true);
 UPDATE finance.policy_version SET state='IN_REVIEW' WHERE id=p;
 UPDATE finance.policy_version SET state='PUBLISHED',checker_id=approver,published_at=clock_timestamp() WHERE id=p;
 INSERT INTO finance.rule_version(tenant_id,company_id,id,policy_id,clause_id,rule_key,version,severity,waivable,state,definition,author_id,checker_id,published_at)
 VALUES(t,c,rule_id,p,cl,k,1,'BLOCK',true,'PUBLISHED',
 jsonb_build_object('rule_id',k,'version',1,'condition',jsonb_build_object('literal',false,'value_type','boolean'),
 'severity','BLOCK','waivable',true,'clause_id',cl),maker,approver,clock_timestamp());
 INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind) VALUES(t,c,d,requester,'W3-WAIVER-'||d,'ADVANCE');
 INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number) VALUES(t,c,d,rev,requester,0);
 INSERT INTO finance.check_run(tenant_id,company_id,id,dossier_id,revision_id,dossier_version,actor_id,policy_id,business_day,input_hash,blocked)
 VALUES(t,c,run_id,d,rev,0,requester,p,day,h,true);
 INSERT INTO finance.check_result(tenant_id,company_id,run_id,rule_key,outcome,severity,detail_code,id,rule_version)
 VALUES(t,c,run_id,'dsl.'||k,'FAIL','BLOCK','RULE_EVALUATED',result_id,1);
 INSERT INTO finance.waiver(tenant_id,company_id,id,run_id,rule_key,dossier_id,revision_id,input_hash,requester_id,reason,expires_at,state,result_id)
 VALUES(t,c,wid,run_id,'dsl.'||k,d,rev,h,requester,'Synthetic reason',clock_timestamp(),'REQUESTED',result_id);
 UPDATE finance.waiver SET state='APPROVED',approver_id=approver,decision_reason='Synthetic approval',expires_at=clock_timestamp()+interval '1 hour' WHERE id=wid;
 a_hash:=finance.valid_waiver_approval(t,c,wid,d,rev,p,h,'dsl.'||k,1);
 IF a_hash IS NULL THEN RAISE EXCEPTION 'exact approved waiver not effective'; END IF;
 IF finance.valid_waiver_approval(t,c,wid,d,gen_random_uuid(),p,h,'dsl.'||k,1) IS NOT NULL
 OR finance.valid_waiver_approval(t,c,wid,d,rev,p,decode(repeat('cd',32),'hex'),'dsl.'||k,1) IS NOT NULL
 OR finance.valid_waiver_approval(t,c,wid,d,rev,p,h,'dsl.'||k,2) IS NOT NULL
 THEN RAISE EXCEPTION 'waiver leaked to changed revision/hash/version'; END IF;
 INSERT INTO finance.check_waiver_binding(tenant_id,company_id,run_id,rule_key,waiver_id,source_run_id,approval_hash)
 VALUES(t,c,run_id,'dsl.'||k,wid,run_id,a_hash);
 IF NOT finance.check_waiver_effective(t,c,run_id,'dsl.'||k) THEN RAISE EXCEPTION 'missing effective binding'; END IF;
 BEGIN
  PERFORM finance.runtime_revoke_waiver(t,c,requester,d,wid,0,'w3-revoke','self revoke',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'requester revocation accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('finance.actor_id',approver::text,true);
 BEGIN
  PERFORM finance.runtime_revoke_waiver(t,c,approver,d,wid,1,'w3-stale','stale revoke',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'stale revocation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 receipt:=finance.runtime_revoke_waiver(t,c,approver,d,wid,0,'w3-revoke','Withdraw exception',ARRAY[]::uuid[],cmd,gen_random_uuid());
 IF receipt<>cmd OR finance.runtime_revoke_waiver(t,c,approver,d,wid,0,'w3-revoke','Withdraw exception',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid())<>cmd
 THEN RAISE EXCEPTION 'revocation not idempotent'; END IF;
 BEGIN
  PERFORM finance.runtime_revoke_waiver(t,c,approver,d,wid,0,'w3-revoke','Changed reason',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'changed replay accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF finance.valid_waiver_approval(t,c,wid,d,rev,p,h,'dsl.'||k,1) IS NOT NULL OR finance.check_waiver_effective(t,c,run_id,'dsl.'||k)
 THEN RAISE EXCEPTION 'revoked exception still effective'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.check_result WHERE id=result_id AND outcome='FAIL')
 OR NOT EXISTS(SELECT 1 FROM finance.waiver WHERE id=wid AND state='APPROVED')
 OR (SELECT count(*) FROM finance.audit_event WHERE resource_id=wid AND action='WAIVER_REVOKED')<>1
 OR (SELECT count(*) FROM finance.outbox WHERE resource_id=wid AND event_type='WAIVER_REVOKED')<>1
 OR (SELECT version FROM finance.dossier WHERE id=d)<>0
 THEN RAISE EXCEPTION 'revocation corrupted history or duplicated side effects'; END IF;
 BEGIN
  DELETE FROM finance.waiver_revocation WHERE waiver_id=wid;
  RAISE EXCEPTION 'revocation receipt deleted';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS: exact waiver binding, independent revocation, replay, immutable findings';
