-- Run after two actual Rust worker invocations.
BEGIN;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='00000000-0000-0000-0000-000000000022';
 a uuid:='00000000-0000-0000-0000-0000000003e9';
 approver uuid:='00000000-0000-0000-0000-0000000003f1';
 ds record; pre record; snap uuid; hold uuid; n integer:=0;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',a::text,true);
 FOR ds IN SELECT id,kind,status,version FROM finance.dossier
 WHERE (tenant_id,company_id)=(t,c) AND code IN ('W5-LINK-PAYMENT','W5-LINK-ADVANCE') ORDER BY kind LOOP
  n:=n+1;
  SELECT pr.run_id,pr.job_id,pr.policy_id,pr.revision_id,cr.blocked
  INTO STRICT pre FROM finance.preflight_request pr JOIN finance.check_run cr
  ON (cr.tenant_id,cr.company_id,cr.id)=(pr.tenant_id,pr.company_id,pr.run_id)
  WHERE (pr.tenant_id,pr.company_id,pr.dossier_id)=(t,c,ds.id);
  IF ds.status<>'REVIEWABLE' OR ds.version<>4 OR pre.blocked
  OR NOT EXISTS(SELECT 1 FROM finance.job j JOIN finance.inbox i
   ON (i.tenant_id,i.company_id,i.event_id,i.fence)=(j.tenant_id,j.company_id,j.id,j.fence)
   WHERE (j.tenant_id,j.company_id,j.id)=(t,c,pre.job_id) AND j.state='SUCCEEDED')
  OR NOT EXISTS(SELECT 1 FROM finance.check_result x WHERE (x.tenant_id,x.company_id,x.run_id,x.rule_key)=(t,c,pre.run_id,('dsl.w5_budget_cap_'||lower(ds.kind))) AND x.outcome='PASS')
  THEN RAISE EXCEPTION 'real preflight failed for %',ds.kind; END IF;
  snap:=gen_random_uuid();
  PERFORM finance.workflow_ready(t,c,ds.id,ds.version,a,pre.run_id,snap,gen_random_uuid(),gen_random_uuid());
  SELECT s.reservation_id INTO STRICT hold FROM finance.dossier_snapshot s
  WHERE (s.tenant_id,s.company_id,s.id,s.dossier_id,s.revision_id,s.check_run_id)=(t,c,snap,ds.id,pre.revision_id,pre.run_id);
  IF NOT EXISTS(SELECT 1 FROM finance.dossier d WHERE (d.tenant_id,d.company_id,d.id)=(t,c,ds.id) AND d.status='READY' AND d.version=5)
  OR NOT EXISTS(SELECT 1 FROM finance.reservation r WHERE (r.tenant_id,r.company_id,r.id)=(t,c,hold) AND r.amount=40 AND r.remaining=40)
  OR EXISTS(SELECT 1 FROM finance.allocation_effect e WHERE (e.tenant_id,e.company_id,e.reservation_id)=(t,c,hold))
  THEN RAISE EXCEPTION 'READY failed or mutated funds for %',ds.kind; END IF;
  PERFORM set_config('finance.actor_id',approver::text,true);
  BEGIN
   PERFORM finance.runtime_release_unsealed_reservation(t,c,approver,ds.id,5,hold,'Must not release sealed hold','w5-sealed-release-'||ds.kind,gen_random_uuid(),gen_random_uuid());
   RAISE EXCEPTION 'sealed hold released';
  EXCEPTION WHEN check_violation THEN NULL; END;
  PERFORM set_config('finance.actor_id',a::text,true);
 END LOOP;
 IF n<>2 THEN RAISE EXCEPTION 'missing PAYMENT or ADVANCE case'; END IF;
END $$;
COMMIT;
SELECT 'PASS: real Rust preflight, rule evaluation, READY and sealed hold protection for PAYMENT and ADVANCE';
