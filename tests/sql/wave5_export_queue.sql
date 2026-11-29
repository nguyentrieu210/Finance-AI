-- Exercise the same restricted SQL enqueue boundary used by the API repository.
-- Synthetic adapter receipts only; independent real rendering is another gate.
BEGIN;
SELECT set_config('finance.tenant_id','00000000-0000-0000-0000-000000000001',true),
 set_config('finance.company_id','00000000-0000-0000-0000-000000000022',true),
 set_config('finance.actor_id','00000000-0000-0000-0000-0000000003e9',true);
SET LOCAL ROLE finance_runtime;
DO $$
DECLARE t uuid:=finance.scope_tenant(); c uuid:=finance.scope_company(); a uuid:=finance.scope_actor();
 item record; cmd uuid; pkg uuid; corr uuid; digest bytea; n integer:=0;
BEGIN
 FOR item IN SELECT d.id,d.kind,d.version,s.id AS snap,s.template_version_id AS tmpl
 FROM finance.dossier d JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.dossier_id)=(d.tenant_id,d.company_id,d.id)
 WHERE (d.tenant_id,d.company_id,d.owner_id)=(t,c,a) AND d.code IN ('W5-LINK-PAYMENT','W5-LINK-ADVANCE')
 AND d.status='READY' AND d.version=5 ORDER BY d.kind LOOP
  n:=n+1;cmd:=gen_random_uuid();pkg:=gen_random_uuid();corr:=gen_random_uuid();
  digest:=sha256(convert_to('finance.export.request/v1','UTF8')||uuid_send(item.id)||uuid_send(item.snap)||uuid_send(item.tmpl)||int8send(item.version));
  INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
  VALUES(t,c,cmd,a,cmd,corr,item.id,'EXPORT_REQUESTED');
  INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
  VALUES(t,c,cmd,cmd,item.id,'EXPORT_REQUESTED');
  INSERT INTO finance.package(tenant_id,company_id,id,snapshot_id,template_id,state,job_id,requested_by,dossier_version)
  VALUES(t,c,pkg,item.snap,item.tmpl,'QUEUED',cmd,a,item.version);
  INSERT INTO finance.idempotency_record(tenant_id,company_id,actor_id,operation_id,key,request_hash,result_id)
  VALUES(t,c,a,'export.request','w5-export-'||item.kind,digest,cmd);
 END LOOP;
 IF n<>2 THEN RAISE EXCEPTION 'expected two sealed export jobs'; END IF;
END $$;
COMMIT;
SELECT 'Prepared two scoped export jobs';
