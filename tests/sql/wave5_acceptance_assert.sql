-- Real fenced worker export completion and actual workflow commands.
-- Synthetic OCR/receipt fixture, no payment dispatch or production policy.
BEGIN;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='00000000-0000-0000-0000-000000000022';
 a uuid:='00000000-0000-0000-0000-0000000003e9';
 accountant uuid:='00000000-0000-0000-0000-000000005001';
 ds record; pack record; review uuid; v bigint; fields uuid[]; n integer:=0;
BEGIN
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 FOR ds IN SELECT id,kind,version,status FROM finance.dossier
 WHERE (tenant_id,company_id)=(t,c) AND code IN ('W5-LINK-PAYMENT','W5-LINK-ADVANCE') ORDER BY kind LOOP
  n:=n+1;
  SELECT p.id,p.job_id,s.id AS snap,s.revision_id,s.reservation_id,s.canonical_manifest_hash
  INTO STRICT pack FROM finance.package p JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.id)=(p.tenant_id,p.company_id,p.snapshot_id)
  WHERE (s.tenant_id,s.company_id,s.dossier_id)=(t,c,ds.id) AND p.state='READY' AND p.manifest_hash IS NOT NULL AND p.artifact_count=3 AND p.artifact_bytes=360;
  IF ds.status<>'EXPORTED' OR ds.version<>6 OR NOT EXISTS(
   SELECT 1 FROM finance.job j JOIN finance.inbox i ON (i.tenant_id,i.company_id,i.event_id,i.fence)=(j.tenant_id,j.company_id,j.id,j.fence)
   WHERE (j.tenant_id,j.company_id,j.id)=(t,c,pack.job_id) AND j.state='SUCCEEDED')
  THEN RAISE EXCEPTION 'worker export completion missing for %',ds.kind; END IF;
  PERFORM set_config('finance.actor_id',a::text,true);
  v:=finance.integration_manual_handoff(t,c,ds.id,ds.version,a,pack.id,gen_random_uuid(),'W5-SYN-'||ds.kind,ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
  PERFORM set_config('finance.actor_id',accountant::text,true);
  review:=gen_random_uuid();
  SELECT dossier_version_out INTO STRICT v FROM finance.workflow_begin_accounting_review(t,c,ds.id,v,accountant,review,'Independent synthetic review',ARRAY[]::uuid[],gen_random_uuid(),gen_random_uuid());
  BEGIN
   PERFORM finance.workflow_decide_accounting_review(t,c,ds.id,v,accountant,review,pack.snap,'ACCEPTED',ARRAY[]::uuid[],'Missing critical confirmations',gen_random_uuid(),gen_random_uuid());
   RAISE EXCEPTION 'accepted without critical fields';
  EXCEPTION WHEN check_violation THEN NULL; END;
  SELECT array_agg(DISTINCT fi.id ORDER BY fi.id) INTO fields
  FROM finance.field_identity fi JOIN finance.field_decision fd
  ON (fd.tenant_id,fd.company_id,fd.run_id,fd.field_path)=(fi.tenant_id,fi.company_id,fi.run_id,fi.field_path)
  WHERE (fd.tenant_id,fd.company_id,fd.dossier_id,fd.revision_id,fd.actor_id)=(t,c,ds.id,pack.revision_id,accountant)
  AND fd.disposition IN ('CONFIRMED_CANDIDATE','CORRECTED') AND cardinality(fd.evidence_ids)>0;
  IF cardinality(fields) IS DISTINCT FROM 3 THEN RAISE EXCEPTION 'critical fixture incomplete'; END IF;
  v:=finance.workflow_decide_accounting_review(t,c,ds.id,v,accountant,review,pack.snap,'ACCEPTED',fields,'Independently reviewed critical fields',gen_random_uuid(),gen_random_uuid());
  IF v<>9 OR NOT EXISTS(SELECT 1 FROM finance.dossier d WHERE (d.tenant_id,d.company_id,d.id)=(t,c,ds.id) AND d.status='ACCEPTED' AND d.version=v)
  OR (SELECT count(*) FROM finance.critical_confirmation x WHERE (x.tenant_id,x.company_id,x.snapshot_id,x.actor_id)=(t,c,pack.snap,accountant))<>3
  OR NOT EXISTS(SELECT 1 FROM finance.dossier_snapshot s WHERE (s.tenant_id,s.company_id,s.id)=(t,c,pack.snap) AND s.canonical_manifest_hash=pack.canonical_manifest_hash)
  OR EXISTS(SELECT 1 FROM finance.allocation_effect e WHERE (e.tenant_id,e.company_id,e.reservation_id)=(t,c,pack.reservation_id))
  THEN RAISE EXCEPTION 'acceptance integrity failure for %',ds.kind; END IF;
 END LOOP;
 IF n<>2 THEN RAISE EXCEPTION 'missing payment or advance acceptance'; END IF;
END $$;
COMMIT;
SELECT 'PASS: PAYMENT and ADVANCE fenced export, manual handoff and independent accounting acceptance without payment';
