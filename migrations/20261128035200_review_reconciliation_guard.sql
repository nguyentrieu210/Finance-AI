-- E18: escalated reconciliation is unresolved and must block review as well.
CREATE OR REPLACE FUNCTION finance.workflow_begin_accounting_review(
 t uuid,c uuid,d uuid,v bigint,a uuid,review_id uuid,reason text,evidence uuid[],cmd uuid,corr uuid
) RETURNS TABLE(review_id_out uuid,dossier_version_out bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; rev uuid; snap uuid; new_version bigint; sorted uuid[];
BEGIN
 IF t IS NULL OR c IS NULL OR d IS NULL OR a IS NULL OR review_id IS NULL OR cmd IS NULL OR corr IS NULL
 OR v IS NULL OR v<0 OR reason IS NULL OR btrim(reason)='' OR octet_length(reason)>4096
 OR evidence IS NULL OR cardinality(evidence)>64
 OR t IS DISTINCT FROM finance.scope_tenant() OR c IS DISTINCT FROM finance.scope_company()
 OR a IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'invalid review begin' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),ARRAY[]::uuid[]) INTO sorted FROM unnest(evidence) x;
 IF cardinality(sorted)<>cardinality(evidence) OR EXISTS(SELECT 1 FROM unnest(evidence) x WHERE x IS NULL)
 THEN RAISE EXCEPTION 'invalid review evidence' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier/v1/'||t::text||'/'||c::text||'/'||d::text,0));
 SELECT * INTO ds FROM finance.dossier WHERE tenant_id=t AND company_id=c AND id=d FOR UPDATE;
 IF NOT FOUND OR ds.owner_id=a OR ds.status<>'HANDED_OFF' OR ds.version<>v
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE m.tenant_id=t AND m.company_id=c
   AND m.actor_id=a AND m.role='ACCOUNTANT' AND m.active
   AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'review authority or state' USING ERRCODE='23514'; END IF;
 SELECT id INTO STRICT rev FROM finance.dossier_revision
  WHERE tenant_id=t AND company_id=c AND dossier_id=d AND number=ds.revision;
 IF NOT EXISTS(SELECT 1 FROM finance.review_assignment ra WHERE ra.tenant_id=t AND ra.company_id=c
   AND ra.dossier_id=d AND ra.revision_id=rev AND ra.accountant_id=a)
 THEN RAISE EXCEPTION 'assigned accountant required' USING ERRCODE='23514'; END IF;
 IF cardinality(sorted)>0 AND (
  SELECT count(DISTINCT e.id) FROM finance.evidence e
  JOIN finance.ocr_run o ON (o.tenant_id,o.company_id,o.id)=(e.tenant_id,e.company_id,e.ocr_run_id)
  JOIN finance.document_ref dr ON (dr.tenant_id,dr.company_id,dr.id)=(o.tenant_id,o.company_id,o.document_id)
  WHERE e.tenant_id=t AND e.company_id=c AND e.id=ANY(sorted)
   AND dr.dossier_id=d AND dr.revision_id=rev
 )<>cardinality(sorted)
 THEN RAISE EXCEPTION 'review evidence outside current revision' USING ERRCODE='23514'; END IF;
 SELECT s.id INTO snap FROM finance.dossier_snapshot s
  WHERE s.tenant_id=t AND s.company_id=c AND s.dossier_id=d AND s.revision_id=rev
  ORDER BY s.sealed_at DESC,s.id DESC LIMIT 1;
 IF snap IS NULL
 OR NOT EXISTS(SELECT 1 FROM finance.handoff h WHERE h.tenant_id=t AND h.company_id=c
    AND h.snapshot_id=snap AND h.state='ACKNOWLEDGED' AND h.external_ref IS NOT NULL)
 OR EXISTS(SELECT 1 FROM finance.reconciliation_case r JOIN finance.handoff h
    ON (h.tenant_id,h.company_id,h.id)=(r.tenant_id,r.company_id,r.handoff_id)
    WHERE h.tenant_id=t AND h.company_id=c AND h.snapshot_id=snap AND r.state<>'RESOLVED')
 THEN RAISE EXCEPTION 'authoritative handoff evidence required' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.accounting_review r WHERE r.tenant_id=t AND r.company_id=c
    AND r.dossier_id=d AND r.snapshot_id=snap)
 THEN RAISE EXCEPTION 'review already exists' USING ERRCODE='23514'; END IF;
 new_version:=v+1;
 INSERT INTO finance.accounting_review(
  tenant_id,company_id,id,dossier_id,snapshot_id,reviewer_id,begin_reason,begin_evidence_ids,begin_dossier_version
 ) VALUES(t,c,review_id,d,snap,a,reason,sorted,new_version);
 UPDATE finance.dossier SET status='ACCOUNTING_REVIEW',version=new_version,
  updated_at=GREATEST(updated_at,clock_timestamp())
 WHERE tenant_id=t AND company_id=c AND id=d;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,d,'REVIEW_BEGUN');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(t,c,cmd,cmd,d,'REVIEW_BEGUN');
 RETURN QUERY SELECT review_id,new_version;
END $$;

CREATE OR REPLACE FUNCTION finance.workflow_decide_accounting_review(
 t uuid,c uuid,d uuid,v bigint,a uuid,review_id uuid,snap_id uuid,
 decision text,confirmed uuid[],reason text,cmd uuid,corr uuid
) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; rev uuid; r finance.accounting_review%ROWTYPE;
 s finance.dossier_snapshot%ROWTYPE; expected uuid[]:=ARRAY[]::uuid[]; submitted uuid[]:=ARRAY[]::uuid[];
 critical_count bigint; confirmed_count bigint; new_version bigint;
BEGIN
 IF t IS NULL OR c IS NULL OR d IS NULL OR a IS NULL OR review_id IS NULL OR snap_id IS NULL
 OR cmd IS NULL OR corr IS NULL OR v IS NULL OR v<0 OR decision IS NULL OR decision NOT IN ('ACCEPTED','RETURNED')
 OR confirmed IS NULL OR cardinality(confirmed)>256 OR reason IS NULL OR btrim(reason)='' OR octet_length(reason)>4096
 OR t IS DISTINCT FROM finance.scope_tenant() OR c IS DISTINCT FROM finance.scope_company()
 OR a IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'invalid review decision' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),ARRAY[]::uuid[]) INTO submitted FROM unnest(confirmed) x;
 IF (decision='RETURNED' AND cardinality(submitted)>0) OR cardinality(submitted)<>cardinality(confirmed) OR EXISTS(SELECT 1 FROM unnest(confirmed) x WHERE x IS NULL)
 THEN RAISE EXCEPTION 'invalid confirmed fields' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier/v1/'||t::text||'/'||c::text||'/'||d::text,0));
 SELECT * INTO ds FROM finance.dossier WHERE tenant_id=t AND company_id=c AND id=d FOR UPDATE;
 IF NOT FOUND OR ds.owner_id=a OR ds.status<>'ACCOUNTING_REVIEW' OR ds.version<>v
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE m.tenant_id=t AND m.company_id=c
   AND m.actor_id=a AND m.role='ACCOUNTANT' AND m.active
   AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'review decision authority or state' USING ERRCODE='23514'; END IF;
 SELECT id INTO STRICT rev FROM finance.dossier_revision
  WHERE tenant_id=t AND company_id=c AND dossier_id=d AND number=ds.revision;
 IF NOT EXISTS(SELECT 1 FROM finance.review_assignment ra WHERE ra.tenant_id=t AND ra.company_id=c
   AND ra.dossier_id=d AND ra.revision_id=rev AND ra.accountant_id=a)
 THEN RAISE EXCEPTION 'assigned accountant required' USING ERRCODE='23514'; END IF;
 SELECT * INTO r FROM finance.accounting_review WHERE tenant_id=t AND company_id=c AND id=review_id
   AND dossier_id=d AND snapshot_id=snap_id AND reviewer_id=a AND state='PENDING' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'pending review missing' USING ERRCODE='23514'; END IF;
 SELECT * INTO s FROM finance.dossier_snapshot WHERE tenant_id=t AND company_id=c AND id=snap_id
   AND dossier_id=d AND revision_id=rev;
 IF NOT FOUND THEN RAISE EXCEPTION 'stale review snapshot' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.reconciliation_case rc JOIN finance.handoff h
    ON (h.tenant_id,h.company_id,h.id)=(rc.tenant_id,rc.company_id,rc.handoff_id)
    WHERE h.tenant_id=t AND h.company_id=c AND h.snapshot_id=snap_id AND rc.state<>'RESOLVED')
 THEN RAISE EXCEPTION 'reconciliation remains open' USING ERRCODE='23514'; END IF;
 IF decision='ACCEPTED' THEN
  IF NOT EXISTS(SELECT 1 FROM finance.policy_version p WHERE p.tenant_id=t AND p.company_id=c
      AND p.id=s.policy_id AND p.state='PUBLISHED' AND p.criticality_complete)
  OR NOT EXISTS(SELECT 1 FROM finance.handoff h WHERE h.tenant_id=t AND h.company_id=c
      AND h.snapshot_id=snap_id AND h.state='ACKNOWLEDGED' AND h.external_ref IS NOT NULL)
  OR s.check_run_id IS NULL
  OR EXISTS(SELECT 1 FROM finance.check_result x WHERE x.tenant_id=t AND x.company_id=c
      AND x.run_id=s.check_run_id AND x.severity='BLOCK' AND x.outcome NOT IN ('PASS','NOT_APPLICABLE'))
  THEN RAISE EXCEPTION 'acceptance guards failed' USING ERRCODE='23514'; END IF;

  SELECT count(*) INTO critical_count FROM finance.policy_critical_field pc
   WHERE pc.tenant_id=t AND pc.company_id=c AND pc.policy_id=s.policy_id;

  WITH valid AS (
   SELECT pc.field_path,fi.id,fi.evidence_ids
   FROM finance.policy_critical_field pc
   JOIN LATERAL (
    SELECT fi0.id,fd0.evidence_ids
    FROM finance.document_ref dr
    JOIN finance.ocr_run o ON (o.tenant_id,o.company_id,o.document_id,o.revision_id)=
      (dr.tenant_id,dr.company_id,dr.id,dr.revision_id)
    JOIN finance.extraction_run er ON (er.tenant_id,er.company_id,er.ocr_run_id)=(o.tenant_id,o.company_id,o.id)
    JOIN finance.extracted_field ef ON (ef.tenant_id,ef.company_id,ef.run_id)=(er.tenant_id,er.company_id,er.id)
    JOIN finance.field_identity fi0 ON (fi0.tenant_id,fi0.company_id,fi0.run_id,fi0.field_path)=
      (ef.tenant_id,ef.company_id,ef.run_id,ef.field_path)
    JOIN LATERAL (
     SELECT fd1.evidence_ids,fd1.disposition
     FROM finance.field_decision fd1
     WHERE fd1.tenant_id=ef.tenant_id AND fd1.company_id=ef.company_id AND fd1.run_id=ef.run_id
      AND fd1.field_path=ef.field_path AND fd1.dossier_id=d AND fd1.revision_id=rev
      AND fd1.actor_id=a AND fd1.dossier_version<=v
     ORDER BY fd1.dossier_version DESC,fd1.created_at DESC,fd1.id DESC LIMIT 1
    ) fd0 ON fd0.disposition IN ('CONFIRMED_CANDIDATE','CORRECTED') AND cardinality(fd0.evidence_ids)>0
    WHERE dr.tenant_id=t AND dr.company_id=c AND dr.dossier_id=d AND dr.revision_id=rev
     AND ef.field_path=pc.field_path
     AND NOT EXISTS(SELECT 1 FROM finance.ocr_run newer WHERE newer.tenant_id=o.tenant_id
       AND newer.company_id=o.company_id AND newer.document_id=o.document_id AND newer.revision_id=o.revision_id
       AND (newer.created_at>o.created_at OR (newer.created_at=o.created_at AND newer.id>o.id)))
    ORDER BY o.created_at DESC,o.id DESC LIMIT 1
   ) fi ON true
   WHERE pc.tenant_id=t AND pc.company_id=c AND pc.policy_id=s.policy_id
  )
  SELECT count(*),COALESCE(array_agg(id ORDER BY id),ARRAY[]::uuid[])
   INTO confirmed_count,expected FROM valid;
  IF confirmed_count<>critical_count OR submitted IS DISTINCT FROM expected
  THEN RAISE EXCEPTION 'critical field confirmation incomplete' USING ERRCODE='23514'; END IF;

  INSERT INTO finance.critical_confirmation(
   tenant_id,company_id,snapshot_id,field_path,actor_id,evidence_id,decision_version
  )
  SELECT t,c,snap_id,pc.field_path,a,fd.evidence_ids[1],v
  FROM finance.policy_critical_field pc
  JOIN finance.field_identity fi ON fi.tenant_id=t AND fi.company_id=c AND fi.id=ANY(submitted)
  JOIN finance.extracted_field ef ON (ef.tenant_id,ef.company_id,ef.run_id,ef.field_path)=
    (fi.tenant_id,fi.company_id,fi.run_id,fi.field_path)
  JOIN LATERAL (
   SELECT x.evidence_ids,x.disposition FROM finance.field_decision x
   WHERE x.tenant_id=fi.tenant_id AND x.company_id=fi.company_id AND x.run_id=fi.run_id
    AND x.field_path=fi.field_path AND x.dossier_id=d AND x.revision_id=rev AND x.actor_id=a
    AND x.dossier_version<=v
   ORDER BY x.dossier_version DESC,x.created_at DESC,x.id DESC LIMIT 1
  ) fd ON fd.disposition IN ('CONFIRMED_CANDIDATE','CORRECTED') AND cardinality(fd.evidence_ids)>0
  WHERE pc.tenant_id=t AND pc.company_id=c AND pc.policy_id=s.policy_id AND pc.field_path=ef.field_path
  ON CONFLICT DO NOTHING;
 END IF;

 UPDATE finance.accounting_review SET state=decision,confirmed_field_ids=submitted,
  decision_reason=reason,decided_at=clock_timestamp()
 WHERE tenant_id=t AND company_id=c AND id=review_id;
 INSERT INTO finance.review_decision(tenant_id,company_id,id,snapshot_id,actor_id,decision,reason)
 VALUES(t,c,cmd,snap_id,a,decision,reason);
 new_version:=v+1;
 UPDATE finance.dossier SET status=decision,version=new_version,updated_at=GREATEST(updated_at,clock_timestamp())
 WHERE tenant_id=t AND company_id=c AND id=d;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,d,'REVIEW_DECIDED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(t,c,cmd,cmd,d,'REVIEW_DECIDED');
 RETURN new_version;
END $$;
