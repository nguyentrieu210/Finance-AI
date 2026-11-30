-- Actual baseline, isolated synthetic records created by financial_binding_assertions.sql.
-- Grant EXECUTE only inside this disposable test transaction and roll back.
BEGIN;
DO $$
DECLARE e finance.signing_envelope%ROWTYPE; r finance.signing_envelope_revision%ROWTYPE;
 i uuid:=gen_random_uuid(); ac uuid:=gen_random_uuid(); o uuid:=gen_random_uuid(); other_o uuid:=gen_random_uuid();
 reviewer uuid:=gen_random_uuid(); wrong uuid:=gen_random_uuid(); nil uuid:='00000000-0000-0000-0000-000000000000';
BEGIN
 SELECT * INTO STRICT e FROM finance.signing_envelope;
 SELECT * INTO STRICT r FROM finance.signing_envelope_revision;
 INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject) VALUES(e.tenant_id,reviewer,'https://synthetic.invalid','inbox-reviewer'),(e.tenant_id,wrong,'https://synthetic.invalid','inbox-other');
 INSERT INTO finance.membership(tenant_id,company_id,actor_id,role) VALUES(e.tenant_id,e.company_id,reviewer,'FINANCE_APPROVER'),(e.tenant_id,e.company_id,wrong,'FINANCE_APPROVER');
 INSERT INTO finance.signing_workflow_instance(tenant_id,company_id,envelope_id,revision_id,id,state) VALUES(e.tenant_id,e.company_id,e.id,r.id,i,'IN_PROGRESS');
 INSERT INTO finance.signing_activation(tenant_id,company_id,envelope_id,revision_id,instance_id,id,node_id,branch_id,event_sequence,state)
 VALUES(e.tenant_id,e.company_id,e.id,r.id,i,ac,'sign',ac,1,'OPEN');
 INSERT INTO finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,instance_id,activation_id,id,assignee_id,kind,gate,mandatory)
 VALUES(e.tenant_id,e.company_id,e.id,r.id,i,ac,o,reviewer,'APPROVAL','HANDOFF',true),
 (e.tenant_id,e.company_id,e.id,r.id,i,ac,other_o,wrong,'DIGITAL_SIGNATURE','HANDOFF',true);
 PERFORM set_config('finance.tenant_id',e.tenant_id::text,true);
 PERFORM set_config('finance.company_id',e.company_id::text,true);
 PERFORM set_config('finance.actor_id',reviewer::text,true);
 IF has_function_privilege('finance_runtime','finance.signing_inbox_candidate(uuid,uuid,uuid,uuid,uuid,uuid,integer)','EXECUTE')
 THEN RAISE EXCEPTION 'unexpected default runtime grant'; END IF;
 EXECUTE 'GRANT EXECUTE ON FUNCTION finance.signing_inbox_candidate(uuid,uuid,uuid,uuid,uuid,uuid,integer) TO finance_runtime';
 EXECUTE 'SET LOCAL ROLE finance_runtime';
 IF (SELECT count(*) FROM finance.signing_inbox_candidate(e.tenant_id,e.company_id,reviewer,nil,nil,nil,50))<>1
 OR NOT EXISTS(SELECT 1 FROM finance.signing_inbox_candidate(e.tenant_id,e.company_id,reviewer,nil,nil,nil,50) q WHERE q.obligation_id=o AND q.task_state='AWAITING_ACTION')
 THEN RAISE EXCEPTION 'assigned task missing or leaked'; END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_inbox_candidate(e.tenant_id,e.company_id,wrong,nil,nil,nil,50))
 OR EXISTS(SELECT 1 FROM finance.signing_inbox_candidate(e.tenant_id,gen_random_uuid(),reviewer,nil,nil,nil,50))
 OR EXISTS(SELECT 1 FROM finance.signing_inbox_candidate(e.tenant_id,e.company_id,reviewer,e.id,r.id,o,50))
 OR EXISTS(SELECT 1 FROM finance.signing_inbox_candidate(e.tenant_id,e.company_id,reviewer,nil,nil,nil,101))
 THEN RAISE EXCEPTION 'scope or paging violation'; END IF;
 EXECUTE 'RESET ROLE';
 UPDATE finance.membership SET active=false WHERE tenant_id=e.tenant_id AND company_id=e.company_id AND actor_id=reviewer;
 EXECUTE 'SET LOCAL ROLE finance_runtime';
 IF EXISTS(SELECT 1 FROM finance.signing_inbox_candidate(e.tenant_id,e.company_id,reviewer,nil,nil,nil,50))
 THEN RAISE EXCEPTION 'revoked membership still visible'; END IF;
 EXECUTE 'RESET ROLE';
 RAISE NOTICE 'PASS: real schema scoped inbox, direct assignment, actor/company isolation, paging, revoked member; runtime execute grant fixture only';
END $$;
ROLLBACK;
