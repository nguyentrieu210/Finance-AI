-- Read-only rule preview for a recorded automatic policy reassessment.
-- Uses the same verified facts and Rust evaluator as owner-requested preflight.
-- No check_run, dossier transition, approval, reservation or payment is created.
CREATE TABLE finance.policy_rule_preview (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,event_id uuid NOT NULL,dossier_id uuid NOT NULL,
 status text NOT NULL CHECK(status IN ('EVALUATED','STALE','RECONCILE_REQUIRED','NO_POLICY','NO_REQUESTER','MATERIAL_LIMIT')),
 material_digest bytea NOT NULL CHECK(octet_length(material_digest)=32),
 results jsonb NOT NULL CHECK(jsonb_typeof(results)='array' AND jsonb_array_length(results)<=1000 AND octet_length(results::text)<=2097152),
 evaluated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,event_id,dossier_id),
 FOREIGN KEY(tenant_id,company_id,event_id,dossier_id) REFERENCES finance.policy_recheck_assessment(tenant_id,company_id,event_id,dossier_id),
 CHECK(status='EVALUATED' OR results='[]'::jsonb)
);
ALTER TABLE finance.policy_rule_preview ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_rule_preview FORCE ROW LEVEL SECURITY;
CREATE TRIGGER policy_rule_preview_immutable BEFORE UPDATE OR DELETE ON finance.policy_rule_preview
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.policy_rule_preview TO finance_workflow_writer;
CREATE POLICY policy_rule_preview_writer ON finance.policy_rule_preview TO finance_workflow_writer
 USING(finance.worker_scope_allowed(tenant_id,company_id))
 WITH CHECK(finance.worker_scope_allowed(tenant_id,company_id));
GRANT SELECT ON finance.policy_rule_preview TO finance_policy_governance;
CREATE POLICY policy_rule_preview_governance ON finance.policy_rule_preview FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());

-- Internal function only. Worker never receives authority to run an arbitrary dossier.
CREATE FUNCTION finance.policy_rule_preview_material(t uuid,c uuid,e uuid,d uuid)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE a finance.policy_recheck_assessment%ROWTYPE; p finance.preflight_request%ROWTYPE; ds finance.dossier%ROWTYPE; rules jsonb; fields jsonb; financial jsonb;
BEGIN
 IF NOT COALESCE(finance.worker_scope_allowed(t,c),false) THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO a FROM finance.policy_recheck_assessment x WHERE (x.tenant_id,x.company_id,x.event_id,x.dossier_id)=(t,c,e,d);
 IF NOT FOUND THEN RAISE EXCEPTION 'assessment not found' USING ERRCODE='23514'; END IF;
 SELECT x.* INTO ds FROM finance.dossier x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,d) FOR UPDATE;
 IF NOT FOUND OR ds.version<>a.dossier_version
 OR NOT EXISTS(SELECT 1 FROM finance.dossier_revision dr WHERE (dr.tenant_id,dr.company_id,dr.dossier_id,dr.id,dr.number)=(t,c,d,a.revision_id,ds.revision))
 OR a.business_day<>(clock_timestamp() AT TIME ZONE 'UTC')::date
 THEN RETURN jsonb_build_object('status','STALE'); END IF;
 IF ds.status NOT IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE') THEN RETURN jsonb_build_object('status','RECONCILE_REQUIRED'); END IF;
 IF a.effective_policy IS NULL THEN RETURN jsonb_build_object('status','NO_POLICY'); END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,ds.owner_id)
 AND m.role='REQUESTER' AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RETURN jsonb_build_object('status','NO_REQUESTER'); END IF;
 PERFORM finance.prototype_policy_lock(t,c,ds.kind);
 IF (SELECT count(*) FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.dossier_kind)=(t,c,ds.kind) AND pv.state='PUBLISHED' AND pv.effective_from<=a.business_day AND a.business_day<pv.effective_until)<>1
 OR NOT EXISTS(SELECT 1 FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id,pv.aggregate_version,pv.dossier_kind,pv.state)=(t,c,a.effective_policy,a.policy_version,ds.kind,'PUBLISHED') AND pv.effective_from<=a.business_day AND a.business_day<pv.effective_until)
 THEN RETURN jsonb_build_object('status','STALE'); END IF;
 p.dossier_id:=d; p.revision_id:=a.revision_id; p.dossier_version:=a.dossier_version; p.policy_id:=a.effective_policy; p.business_day:=a.business_day;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'name',r.rule_key,'version',r.version,'severity',r.severity,'definition',r.definition) ORDER BY r.rule_key,r.id),'[]'::jsonb) INTO rules
 FROM (SELECT * FROM finance.rule_version WHERE (tenant_id,company_id,policy_id)=(t,c,p.policy_id) AND state='PUBLISHED' ORDER BY rule_key,id LIMIT 1001) r;
 IF jsonb_array_length(rules)>1000 OR octet_length(rules::text)>4194304 THEN RETURN jsonb_build_object('status','MATERIAL_LIMIT'); END IF;
 SELECT coalesce(jsonb_agg(row.data ORDER BY row.document,row.path),'[]'::jsonb) INTO fields
 FROM (
 SELECT o.document_id AS document,f.field_path AS path,
 jsonb_build_object('document',o.document_id,'path',f.field_path,
 'value',CASE WHEN q.disposition IN ('CONFIRMED_CANDIDATE','CORRECTED') THEN q.normalized_value END,
 'verified',coalesce(q.disposition IN ('CONFIRMED_CANDIDATE','CORRECTED') AND cardinality(q.evidence_ids)>0,false),
 'evidence',coalesce(to_jsonb(q.evidence_ids),'[]'::jsonb)) AS data
 FROM finance.document_ref dr JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(dr.tenant_id,dr.company_id,dr.id)
 JOIN finance.upload_intent u ON (u.tenant_id,u.company_id,u.id)=(dr.tenant_id,dr.company_id,dr.id)
 JOIN finance.ocr_run o ON (o.tenant_id,o.company_id,o.document_id,o.revision_id,o.generation)=(dr.tenant_id,dr.company_id,dr.id,dr.revision_id,b.generation)
 JOIN finance.extraction_run x ON (x.tenant_id,x.company_id,x.ocr_run_id)=(o.tenant_id,o.company_id,o.id)
 JOIN finance.extracted_field f ON (f.tenant_id,f.company_id,f.run_id)=(x.tenant_id,x.company_id,x.id)
 LEFT JOIN LATERAL (
 SELECT q.disposition,q.normalized_value,q.evidence_ids FROM finance.field_decision q
 WHERE (q.tenant_id,q.company_id,q.run_id,q.field_path,q.dossier_id,q.revision_id)=(f.tenant_id,f.company_id,f.run_id,f.field_path,p.dossier_id,p.revision_id)
 AND q.dossier_version<=p.dossier_version ORDER BY q.dossier_version DESC,q.created_at DESC,q.id DESC LIMIT 1
 ) q ON true
 WHERE (dr.tenant_id,dr.company_id,dr.dossier_id,dr.revision_id)=(t,c,p.dossier_id,p.revision_id)
 AND b.scan_state='CLEAN' AND u.state='FINALIZED' AND u.generation=b.generation AND b.sha256_digest=u.declared_sha256 AND o.source_digest=b.sha256_digest
 AND NOT EXISTS(SELECT 1 FROM finance.ocr_run newer WHERE (newer.tenant_id,newer.company_id,newer.document_id,newer.revision_id)=(o.tenant_id,o.company_id,o.document_id,o.revision_id)
 AND (newer.created_at,newer.id)>(o.created_at,o.id))
 ORDER BY o.document_id,f.field_path LIMIT 5001
 ) row;
 IF jsonb_array_length(fields)>5000 OR octet_length(fields::text)>8388608 THEN RETURN jsonb_build_object('status','MATERIAL_LIMIT'); END IF;
 financial:=finance.runtime_verified_financial_facts(t,c,p.dossier_id,p.revision_id,p.policy_id,p.dossier_version);
 RETURN jsonb_build_object('status','EVALUATED','material',jsonb_build_object('invoice_document_count',(SELECT count(*) FROM finance.upload_intent u WHERE (u.tenant_id,u.company_id,u.dossier_id,u.revision_id)=(t,c,p.dossier_id,p.revision_id) AND u.document_kind='INVOICE' AND u.state<>'CANCELLED'),'financial',financial,'policy',p.policy_id,'revision',p.revision_id,'version',p.dossier_version,'rules',rules,'fields',fields));
END $$;
ALTER FUNCTION finance.policy_rule_preview_material(uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.policy_rule_preview_material(uuid,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION finance.next_policy_rule_preview(t uuid,c uuid)
RETURNS TABLE(event_id uuid,dossier_id uuid,preview jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE e uuid; d uuid;
BEGIN
 IF NOT COALESCE(finance.worker_scope_allowed(t,c),false) THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('finance.policy.preview/v1/'||t::text||'/'||c::text,0)) THEN RETURN; END IF;
 SELECT a.event_id,a.dossier_id INTO e,d FROM finance.policy_recheck_assessment a
 WHERE (a.tenant_id,a.company_id)=(t,c) AND NOT EXISTS(SELECT 1 FROM finance.policy_rule_preview x WHERE (x.tenant_id,x.company_id,x.event_id,x.dossier_id)=(t,c,a.event_id,a.dossier_id))
 ORDER BY a.assessed_at,a.event_id,a.dossier_id LIMIT 1;
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY SELECT e,d,finance.policy_rule_preview_material(t,c,e,d);
END $$;
ALTER FUNCTION finance.next_policy_rule_preview(uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.next_policy_rule_preview(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.next_policy_rule_preview(uuid,uuid) TO finance_job_worker;

CREATE FUNCTION finance.complete_policy_rule_preview(t uuid,c uuid,e uuid,d uuid,preview jsonb,results jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE live jsonb; material jsonb; item jsonb; rule jsonb; seen uuid[]:=ARRAY[]::uuid[]; ev uuid[];
BEGIN
 IF NOT COALESCE(finance.worker_scope_allowed(t,c),false) THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.policy.preview/v1/'||t::text||'/'||c::text,0));
 live:=finance.policy_rule_preview_material(t,c,e,d);
 IF live IS DISTINCT FROM preview OR jsonb_typeof(results) IS DISTINCT FROM 'array' OR jsonb_array_length(results)>1000
 OR octet_length(results::text)>2097152 THEN RAISE EXCEPTION 'stale preview' USING ERRCODE='23514'; END IF;
 IF live->>'status'='EVALUATED' THEN
  material:=live->'material';
  IF jsonb_array_length(results)<>jsonb_array_length(material->'rules') THEN RAISE EXCEPTION 'incomplete preview' USING ERRCODE='23514'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(results) LOOP
   SELECT value INTO rule FROM jsonb_array_elements(material->'rules') WHERE value->>'id'=item->>'id';
   IF NOT FOUND OR (item->>'version')::bigint IS DISTINCT FROM (rule->>'version')::bigint
   OR (item->>'id')::uuid=ANY(seen) OR item->>'outcome' IS NULL OR item->>'outcome' NOT IN ('PASS','FAIL','UNKNOWN','ERROR','NOT_APPLICABLE')
   OR item->>'detail' IS NULL OR item->>'detail' NOT IN ('RULE_EVALUATED','RULE_COMPILE_ERROR')
   OR jsonb_typeof(item->'evidence') IS DISTINCT FROM 'array' OR jsonb_array_length(item->'evidence')>256
   THEN RAISE EXCEPTION 'invalid preview result' USING ERRCODE='23514'; END IF;
   seen:=array_append(seen,(item->>'id')::uuid);
   SELECT coalesce(array_agg(DISTINCT z::uuid ORDER BY z::uuid),ARRAY[]::uuid[]) INTO ev FROM jsonb_array_elements_text(item->'evidence') z;
   IF cardinality(ev)<>jsonb_array_length(item->'evidence') OR EXISTS(SELECT 1 FROM unnest(ev) v WHERE NOT EXISTS(
    SELECT 1 FROM jsonb_array_elements((material->'fields')||(material->'financial')) fld
    CROSS JOIN LATERAL jsonb_array_elements_text(fld->'evidence') source
    WHERE fld->>'verified'='true' AND source=v::text))
   THEN RAISE EXCEPTION 'unbound preview evidence' USING ERRCODE='23514'; END IF;
  END LOOP;
 ELSIF results<>'[]'::jsonb THEN RAISE EXCEPTION 'skipped preview must be empty' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.policy_rule_preview(tenant_id,company_id,event_id,dossier_id,status,material_digest,results)
 VALUES(t,c,e,d,live->>'status',sha256(convert_to(live::text,'UTF8')),results);
END $$;
ALTER FUNCTION finance.complete_policy_rule_preview(uuid,uuid,uuid,uuid,jsonb,jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.complete_policy_rule_preview(uuid,uuid,uuid,uuid,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.complete_policy_rule_preview(uuid,uuid,uuid,uuid,jsonb,jsonb) TO finance_job_worker;
