-- Disposable synthetic DB only, after prototype_fixture.sql.
BEGIN;
INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000a101','https://synthetic.invalid','workspace-accountant'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000a102','https://synthetic.invalid','workspace-requester-2');
INSERT INTO finance.membership(tenant_id,company_id,actor_id,role) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000a101','ACCOUNTANT'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000a102','REQUESTER');
INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind) VALUES
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000a201','00000000-0000-0000-0000-0000000003e9','WS-OWNER1','SETTLEMENT'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000a202','00000000-0000-0000-0000-00000000a102','WS-OWNER2','PAYMENT'),
('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000b','00000000-0000-0000-0000-00000000a203','00000000-0000-0000-0000-0000000003e9','WS-OTHER','PAYMENT');
INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
SELECT tenant_id,company_id,id,CASE code WHEN 'WS-OWNER1' THEN '00000000-0000-0000-0000-00000000a301'::uuid WHEN 'WS-OWNER2' THEN '00000000-0000-0000-0000-00000000a302'::uuid ELSE '00000000-0000-0000-0000-00000000a303'::uuid END,owner_id,0
FROM finance.dossier WHERE code LIKE 'WS-%';
INSERT INTO finance.review_assignment(tenant_id,company_id,dossier_id,revision_id,accountant_id,assigned_by)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000a201','00000000-0000-0000-0000-00000000a301','00000000-0000-0000-0000-00000000a101','00000000-0000-0000-0000-0000000003f1');
SELECT set_config('finance.tenant_id','00000000-0000-0000-0000-000000000001',true);
SELECT set_config('finance.company_id','00000000-0000-0000-0000-00000000000a',true);
SELECT set_config('finance.actor_id','00000000-0000-0000-0000-0000000003e9',true);
INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000a401','00000000-0000-0000-0000-0000000003e9','00000000-0000-0000-0000-00000000a401','00000000-0000-0000-0000-00000000a401','00000000-0000-0000-0000-00000000a201','DOSSIER_CREATED');
INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
VALUES('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-00000000a401','00000000-0000-0000-0000-00000000a401','00000000-0000-0000-0000-00000000a201','DOSSIER_CREATED');
SET LOCAL ROLE finance_runtime;
SELECT set_config('finance.tenant_id','00000000-0000-0000-0000-000000000001',true);
SELECT set_config('finance.company_id','00000000-0000-0000-0000-00000000000a',true);
DO $$
DECLARE t uuid:=finance.scope_tenant(); c uuid:=finance.scope_company(); nil uuid:='00000000-0000-0000-0000-000000000000';
 a uuid; d uuid:='00000000-0000-0000-0000-00000000a201'; j uuid:='00000000-0000-0000-0000-00000000a401';
BEGIN
 a:='00000000-0000-0000-0000-0000000003e9'; PERFORM set_config('finance.actor_id',a::text,true);
 IF (SELECT count(*) FROM finance.runtime_workspace_dossier_context(t,c,a,NULL,nil,100) WHERE code LIKE 'WS-%')<>1 OR NOT EXISTS(SELECT 1 FROM finance.runtime_workspace_dossier_context(t,c,a,d,nil,1) WHERE can_request AND NOT can_approve AND NOT can_account)
 OR NOT EXISTS(SELECT 1 FROM finance.runtime_workspace_jobs(t,c,a,nil,100) WHERE id=j AND state='QUEUED') THEN RAISE EXCEPTION 'owner projection failed'; END IF;
 a:='00000000-0000-0000-0000-00000000a101'; PERFORM set_config('finance.actor_id',a::text,true);
 IF (SELECT count(*) FROM finance.runtime_workspace_dossier_context(t,c,a,NULL,nil,100) WHERE code LIKE 'WS-%')<>1 OR NOT EXISTS(SELECT 1 FROM finance.runtime_workspace_dossier_context(t,c,a,d,nil,1) WHERE can_account AND NOT can_request AND NOT can_approve) OR EXISTS(SELECT 1 FROM finance.runtime_workspace_jobs(t,c,a,nil,100) WHERE id=j) THEN RAISE EXCEPTION 'accountant assignment isolation failed'; END IF;
 a:='00000000-0000-0000-0000-0000000003f1'; PERFORM set_config('finance.actor_id',a::text,true);
 IF (SELECT count(*) FROM finance.runtime_workspace_dossier_context(t,c,a,NULL,nil,100) WHERE code LIKE 'WS-%')<>2 OR EXISTS(SELECT 1 FROM finance.runtime_workspace_dossier_context(t,c,a,NULL,nil,100) WHERE NOT can_approve OR can_request OR can_account) OR EXISTS(SELECT 1 FROM finance.runtime_workspace_jobs(t,c,a,nil,100) WHERE id=j) THEN RAISE EXCEPTION 'approver scope failed'; END IF;
 a:='00000000-0000-0000-0000-0000000003ea'; PERFORM set_config('finance.actor_id',a::text,true);
 IF EXISTS(SELECT 1 FROM finance.runtime_workspace_dossier_context(t,c,a,NULL,nil,100)) OR EXISTS(SELECT 1 FROM finance.runtime_workspace_jobs(t,c,a,nil,100)) THEN RAISE EXCEPTION 'expired grant read'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: workspace owner, assigned accountant, independent approver, expired and cross-company job isolation';
