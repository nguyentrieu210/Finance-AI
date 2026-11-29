-- Pin the complete published template set inside the existing READY manifest.
CREATE OR REPLACE FUNCTION finance.workflow_ready(
 t uuid,c uuid,d uuid,v bigint,a uuid,check_id uuid,snap_id uuid,cmd uuid,corr uuid
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; rev uuid; cr finance.check_run%ROWTYPE;
 policy_row finance.policy_version%ROWTYPE; form_row finance.form_version%ROWTYPE;
 template_row finance.template_version%ROWTYPE; reservation_id uuid; manifest bytea; ack_manifest jsonb; render_material jsonb; saved_form finance.revision_form_value%ROWTYPE; waiver_manifest jsonb; fresh_risks jsonb; template_plan jsonb;
BEGIN
 IF t IS NULL OR c IS NULL OR d IS NULL OR a IS NULL OR check_id IS NULL OR snap_id IS NULL
 OR cmd IS NULL OR corr IS NULL OR v IS NULL OR v<0
 OR t IS DISTINCT FROM finance.scope_tenant() OR c IS DISTINCT FROM finance.scope_company()
 OR a IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'invalid ready command' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier/v1/'||t::text||'/'||c::text||'/'||d::text,0));
 SELECT * INTO ds FROM finance.dossier WHERE tenant_id=t AND company_id=c AND id=d FOR UPDATE;
 IF NOT FOUND OR ds.owner_id<>a OR ds.status<>'REVIEWABLE' OR ds.version<>v
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE m.tenant_id=t AND m.company_id=c
  AND m.actor_id=a AND m.role='REQUESTER' AND m.active
  AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'ready authority or state' USING ERRCODE='23514'; END IF;
 SELECT id INTO STRICT rev FROM finance.dossier_revision
  WHERE tenant_id=t AND company_id=c AND dossier_id=d AND number=ds.revision;
 SELECT * INTO cr FROM finance.check_run
  WHERE tenant_id=t AND company_id=c AND id=check_id AND dossier_id=d
  AND revision_id=rev AND dossier_version=v AND actor_id=a;
 IF NOT FOUND OR cr.blocked OR cr.policy_id IS NULL
 OR EXISTS(SELECT 1 FROM finance.check_run newer WHERE newer.tenant_id=t AND newer.company_id=c
   AND newer.dossier_id=d AND newer.revision_id=rev AND newer.dossier_version=v
   AND (newer.created_at,newer.id)>(cr.created_at,cr.id))
 OR NOT EXISTS(SELECT 1 FROM finance.check_result x WHERE x.tenant_id=t AND x.company_id=c
   AND x.run_id=check_id)
 OR EXISTS(SELECT 1 FROM finance.check_result x WHERE x.tenant_id=t AND x.company_id=c
   AND x.run_id=check_id AND x.severity='BLOCK' AND x.outcome NOT IN ('PASS','NOT_APPLICABLE') AND NOT finance.check_waiver_effective(t,c,check_id,x.rule_key))
 THEN RAISE EXCEPTION 'blocking checks' USING ERRCODE='23514'; END IF;
 -- Serialize against other company seals and recheck before READY.
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.risk.document-reuse/v1/'||t||'/'||c,0));
 IF finance.current_invoice_byte_reuse(t,c,d,rev) AND NOT EXISTS(
  SELECT 1 FROM finance.check_result x JOIN finance.check_acknowledgment ack
  ON (ack.tenant_id,ack.company_id,ack.run_id,ack.rule_key)=(x.tenant_id,x.company_id,x.run_id,x.rule_key)
  WHERE (x.tenant_id,x.company_id,x.run_id,x.rule_key)=(t,c,check_id,'risk.invoice_bytes')
  AND x.outcome='FAIL' AND x.severity='WARNING' AND ack.actor_id=a)
 THEN RAISE EXCEPTION 'invoice reuse warning changed; repeat preflight and acknowledge' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.check_result x
  WHERE x.tenant_id=t AND x.company_id=c AND x.run_id=check_id
   AND x.severity='WARNING' AND x.outcome='FAIL' AND NOT EXISTS(
    SELECT 1 FROM finance.check_acknowledgment w
    WHERE (w.tenant_id,w.company_id,w.run_id,w.rule_key,w.actor_id)=(t,c,check_id,x.rule_key,a)))
 THEN RAISE EXCEPTION 'warning acknowledgment required' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_array(w.id,w.rule_key,w.actor_id,w.reason)
    ORDER BY w.rule_key,w.id),'[]'::jsonb) INTO ack_manifest
 FROM finance.check_acknowledgment w
 JOIN finance.check_result x ON (x.tenant_id,x.company_id,x.run_id,x.rule_key)=
  (w.tenant_id,w.company_id,w.run_id,w.rule_key)
 WHERE (w.tenant_id,w.company_id,w.run_id,w.actor_id)=(t,c,check_id,a)
  AND x.severity='WARNING' AND x.outcome='FAIL';
 PERFORM finance.prototype_policy_lock(t,c,ds.kind);
 SELECT * INTO policy_row FROM finance.policy_version
  WHERE tenant_id=t AND company_id=c AND id=cr.policy_id AND state='PUBLISHED'
  AND dossier_kind=ds.kind AND effective_from<=cr.business_day AND cr.business_day<effective_until;
 IF NOT FOUND OR cr.policy_id IS DISTINCT FROM finance.prototype_effective_policy(t,c,ds.kind,cr.business_day) THEN RAISE EXCEPTION 'effective policy unavailable' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.checklist_item ci WHERE ci.tenant_id=t AND ci.company_id=c
   AND ci.policy_id=cr.policy_id AND ci.mandatory AND NOT EXISTS(
    SELECT 1 FROM finance.upload_intent u JOIN finance.document_blob b
     ON (b.tenant_id,b.company_id,b.id)=(u.tenant_id,u.company_id,u.id)
    WHERE u.tenant_id=t AND u.company_id=c AND u.dossier_id=d AND u.revision_id=rev
     AND u.actor_id=a AND u.document_kind=ci.document_kind AND u.state='FINALIZED' AND b.scan_state='CLEAN'))
 THEN RAISE EXCEPTION 'mandatory document missing' USING ERRCODE='23514'; END IF;
 SELECT fv.* INTO form_row FROM finance.form_version fv JOIN finance.revision_form_pin pin
  ON (pin.tenant_id,pin.company_id,pin.form_version_id,pin.policy_id)=(fv.tenant_id,fv.company_id,fv.id,fv.policy_id)
  WHERE (pin.tenant_id,pin.company_id,pin.dossier_id,pin.revision_id,pin.policy_id)=(t,c,d,rev,cr.policy_id)
  AND fv.state='PUBLISHED' AND pin.schema_hash=sha256(convert_to(fv.schema_json::text,'UTF8'));
 IF NOT FOUND THEN RAISE EXCEPTION 'published form unavailable' USING ERRCODE='23514'; END IF;
 SELECT * INTO template_row FROM finance.template_version WHERE tenant_id=t AND company_id=c
  AND policy_id=cr.policy_id AND state='PUBLISHED' ORDER BY version DESC,id DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'published template unavailable' USING ERRCODE='23514'; END IF;
 -- All published templates of the selected policy comprise the approved
 -- export set. Preserve the legacy primary template and deterministic order.
 SELECT jsonb_agg(jsonb_build_object('id',tv.id,'version',tv.version,'format',tv.format,
   'sha256',encode(tv.source_digest,'hex')) ORDER BY (tv.id<>template_row.id),tv.name,tv.id)
 INTO template_plan FROM finance.template_version tv
 WHERE (tv.tenant_id,tv.company_id,tv.policy_id)=(t,c,cr.policy_id) AND tv.state='PUBLISHED';
 IF template_plan IS NULL OR jsonb_array_length(template_plan) NOT BETWEEN 1 AND 32
 THEN RAISE EXCEPTION 'invalid export template set' USING ERRCODE='23514'; END IF;

 reservation_id:=finance.current_bound_reservation(t,c,d,rev,cr.policy_id,v);
 IF reservation_id IS NULL THEN RAISE EXCEPTION 'active reservation required' USING ERRCODE='23514'; END IF;
 IF cr.business_day IS DISTINCT FROM (clock_timestamp() AT TIME ZONE 'UTC')::date OR cr.financial_digest IS DISTINCT FROM sha256(convert_to(finance.runtime_verified_financial_facts(t,c,d,rev,cr.policy_id,v)::text,'UTF8')) THEN RAISE EXCEPTION 'financial facts changed; rerun preflight' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.upload_intent u WHERE u.tenant_id=t AND u.company_id=c
   AND u.dossier_id=d AND u.revision_id=rev AND u.state<>'CANCELLED'
   AND (u.state<>'FINALIZED' OR NOT EXISTS(SELECT 1 FROM finance.document_blob b
     WHERE b.tenant_id=u.tenant_id AND b.company_id=u.company_id AND b.id=u.id
     AND b.scan_state='CLEAN')))
 THEN RAISE EXCEPTION 'unclean document' USING ERRCODE='23514'; END IF;
 render_material:=jsonb_build_object(
 'schema','finance.export.material.v1','dossier',d,'revision',rev,'snapshot',snap_id,
 'template',template_row.id,'template_digest',encode(template_row.source_digest,'hex'),'template_plan',template_plan,
 'fields',COALESCE((SELECT jsonb_agg(row.item ORDER BY row.path,row.document) FROM (
 SELECT f.field_path AS path,o.document_id AS document,jsonb_build_object('path',f.field_path,'document',o.document_id,'value',q.normalized_value,'evidence',q.evidence_ids) AS item
 FROM finance.document_ref dr JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(dr.tenant_id,dr.company_id,dr.id)
 JOIN finance.upload_intent u ON (u.tenant_id,u.company_id,u.id)=(dr.tenant_id,dr.company_id,dr.id)
 JOIN finance.ocr_run o ON (o.tenant_id,o.company_id,o.document_id,o.revision_id,o.generation)=(dr.tenant_id,dr.company_id,dr.id,dr.revision_id,b.generation)
 JOIN finance.extraction_run x ON (x.tenant_id,x.company_id,x.ocr_run_id)=(o.tenant_id,o.company_id,o.id)
 JOIN finance.extracted_field f ON (f.tenant_id,f.company_id,f.run_id)=(x.tenant_id,x.company_id,x.id)
 JOIN LATERAL (SELECT q.disposition,q.normalized_value,q.evidence_ids FROM finance.field_decision q
 WHERE (q.tenant_id,q.company_id,q.run_id,q.field_path,q.dossier_id,q.revision_id)=(f.tenant_id,f.company_id,f.run_id,f.field_path,d,rev)
 AND q.dossier_version<=v ORDER BY q.dossier_version DESC,q.created_at DESC,q.id DESC LIMIT 1) q ON true
 WHERE (dr.tenant_id,dr.company_id,dr.dossier_id,dr.revision_id)=(t,c,d,rev)
 AND b.scan_state='CLEAN' AND u.state='FINALIZED' AND u.generation=b.generation AND o.source_digest=b.sha256_digest
 AND q.disposition IN ('CONFIRMED_CANDIDATE','CORRECTED') AND cardinality(q.evidence_ids)>0
 AND NOT EXISTS(SELECT 1 FROM finance.ocr_run newer WHERE (newer.tenant_id,newer.company_id,newer.document_id,newer.revision_id)=(o.tenant_id,o.company_id,o.document_id,o.revision_id)
 AND (newer.created_at,newer.id)>(o.created_at,o.id))
 LIMIT 5001) row),'[]'::jsonb),
 'documents',COALESCE((SELECT jsonb_agg(jsonb_build_object('id',b.id,'sha256',encode(b.sha256_digest,'hex'),'mime',b.mime,'bytes',b.byte_count,'kind',u.document_kind) ORDER BY b.id)
 FROM finance.upload_intent u JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(u.tenant_id,u.company_id,u.id)
 WHERE (u.tenant_id,u.company_id,u.dossier_id,u.revision_id)=(t,c,d,rev) AND u.state='FINALIZED' AND u.generation=b.generation AND b.scan_state='CLEAN'),'[]'::jsonb),
 'checks',COALESCE((SELECT jsonb_agg(jsonb_build_object('key',x.rule_key,'outcome',x.outcome,'severity',x.severity,'detail',x.detail_code,'version',x.rule_version,'evidence',x.evidence_ids) ORDER BY x.rule_key)
 FROM finance.check_result x WHERE (x.tenant_id,x.company_id,x.run_id)=(t,c,check_id)),'[]'::jsonb),
 'form',form_row.schema_json);
 -- Bind the latest user assertion into the sealed manifest, never into
 -- the verified-fact field array. A newly entered assertion must precede
 -- the check run on this same revision.
 SELECT x.* INTO saved_form FROM finance.revision_form_value x
 WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id,x.actor_id)=(t,c,d,rev,a)
 ORDER BY x.dossier_version DESC LIMIT 1;
 IF FOUND THEN
  IF saved_form.schema_hash<>sha256(convert_to(form_row.schema_json::text,'UTF8'))
   OR saved_form.dossier_version>cr.dossier_version OR saved_form.created_at>cr.created_at
   OR NOT finance.form_values_valid(form_row.schema_json,saved_form.values_json)
  THEN RAISE EXCEPTION 'form assertions stale or invalid' USING ERRCODE='23514'; END IF;
  render_material:=render_material||jsonb_build_object('form_assertions',jsonb_build_object(
   'receipt_id',saved_form.id,'schema_hash',encode(saved_form.schema_hash,'hex'),
   'values_hash',encode(saved_form.values_hash,'hex'),'dossier_version',saved_form.dossier_version,
   'values',saved_form.values_json,'verified',false));
 ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(form_row.schema_json->'fields') fld
  WHERE COALESCE((fld->>'required')::boolean,false) AND fld->>'source_path' IS NULL)
 THEN RAISE EXCEPTION 'required manually entered form values missing' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('key',b.rule_key,'waiver_id',b.waiver_id,'source_run_id',b.source_run_id,'approval_hash',encode(b.approval_hash,'hex')) ORDER BY b.rule_key),'[]'::jsonb)
 INTO waiver_manifest FROM finance.check_waiver_binding b WHERE (b.tenant_id,b.company_id,b.run_id)=(t,c,check_id);
 IF EXISTS(SELECT 1 FROM finance.check_waiver_binding b WHERE (b.tenant_id,b.company_id,b.run_id)=(t,c,check_id) AND NOT finance.check_waiver_effective(t,c,check_id,b.rule_key))
 THEN RAISE EXCEPTION 'waiver no longer effective' USING ERRCODE='23514'; END IF;
 render_material:=render_material||jsonb_build_object('waivers',waiver_manifest);
 -- Re-evaluate current historical candidates while holding the same company seal lock.
 -- Use the complete current preflight field projection (including ambiguous
 -- unconfirmed candidates), not a filtered export view.
 fresh_risks:=finance.verified_risk_findings(t,c,d,finance.current_risk_fields(t,c,d,rev,v),
  finance.runtime_verified_financial_facts(t,c,d,rev,cr.policy_id,v))
  ||finance.verified_near_risk(t,c,d,finance.current_risk_fields(t,c,d,rev,v));
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(fresh_risks) q
  WHERE q->>'outcome'='FAIL' AND NOT EXISTS(
   SELECT 1 FROM finance.check_result x JOIN finance.check_acknowledgment ack
    ON (ack.tenant_id,ack.company_id,ack.run_id,ack.rule_key)=(x.tenant_id,x.company_id,x.run_id,x.rule_key)
   WHERE (x.tenant_id,x.company_id,x.run_id,x.rule_key)=(t,c,check_id,q->>'key')
    AND x.outcome='FAIL' AND x.severity='WARNING' AND ack.actor_id=a
    AND x.evidence_ids=ARRAY(SELECT z::uuid FROM jsonb_array_elements_text(q->'evidence') z)))
 THEN RAISE EXCEPTION 'risk findings changed; recheck and acknowledge' USING ERRCODE='23514'; END IF;

 IF jsonb_array_length(render_material->'fields')>5000 OR octet_length(render_material::text)>16777216 THEN RAISE EXCEPTION 'export material too large' USING ERRCODE='23514'; END IF;
 manifest:=sha256(convert_to(jsonb_build_array(
  d,rev,v,check_id,encode(cr.input_hash,'hex'),cr.policy_id,
  form_row.id,template_row.id,reservation_id,(SELECT encode(x.binding_material_hash,'hex') FROM finance.reservation x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,reservation_id)),ack_manifest,render_material
 )::text,'UTF8'));
 INSERT INTO finance.dossier_snapshot(
  tenant_id,company_id,id,dossier_id,revision_id,policy_id,check_run_id,input_hash,
  canonical_manifest_hash,form_version_id,template_version_id,reservation_id,export_material
 ) VALUES(t,c,snap_id,d,rev,cr.policy_id,check_id,cr.input_hash,manifest,
  form_row.id,template_row.id,reservation_id,render_material);
 IF saved_form.id IS NOT NULL THEN
  INSERT INTO finance.snapshot_member(tenant_id,company_id,snapshot_id,id,kind,resource_id,digest)
  VALUES(t,c,snap_id,gen_random_uuid(),'FORM_VALUES',saved_form.id,saved_form.values_hash);
 END IF;
 INSERT INTO finance.snapshot_member(tenant_id,company_id,snapshot_id,id,kind,resource_id,digest)
 SELECT t,c,snap_id,gen_random_uuid(),'WAIVER',b.waiver_id,b.approval_hash
 FROM finance.check_waiver_binding b WHERE (b.tenant_id,b.company_id,b.run_id)=(t,c,check_id);
 PERFORM finance.seal_acceptance_claims(t,c,d,rev,cr.policy_id,reservation_id,snap_id);
 PERFORM finance.seal_extra_settlement(t,c,d,rev,cr.policy_id,reservation_id,v,snap_id);
 INSERT INTO finance.snapshot_member(tenant_id,company_id,snapshot_id,id,kind,resource_id,digest) VALUES
  (t,c,snap_id,gen_random_uuid(),'CHECK_RUN',check_id,cr.input_hash),
  (t,c,snap_id,gen_random_uuid(),'POLICY',policy_row.id,policy_row.source_digest),
  (t,c,snap_id,gen_random_uuid(),'FORM',form_row.id,sha256(convert_to(form_row.schema_json::text,'UTF8'))),
  (t,c,snap_id,gen_random_uuid(),'TEMPLATE',template_row.id,template_row.source_digest),
  (t,c,snap_id,gen_random_uuid(),'RESERVATION',reservation_id,
   sha256(convert_to(jsonb_build_array(reservation_id)::text,'UTF8')));
 INSERT INTO finance.snapshot_member(tenant_id,company_id,snapshot_id,id,kind,resource_id,digest)
 SELECT t,c,snap_id,gen_random_uuid(),'TEMPLATE',(p->>'id')::uuid,decode(p->>'sha256','hex')
 FROM jsonb_array_elements(template_plan) p WHERE (p->>'id')::uuid<>template_row.id;
 INSERT INTO finance.snapshot_member(tenant_id,company_id,snapshot_id,id,kind,resource_id,digest)
 SELECT t,c,snap_id,gen_random_uuid(),'WARNING_ACK',w.id,
  sha256(convert_to(jsonb_build_array(w.id,w.rule_key,w.actor_id,w.reason)::text,'UTF8'))
 FROM finance.check_acknowledgment w JOIN finance.check_result x
  ON (x.tenant_id,x.company_id,x.run_id,x.rule_key)=(w.tenant_id,w.company_id,w.run_id,w.rule_key)
 WHERE (w.tenant_id,w.company_id,w.run_id,w.actor_id)=(t,c,check_id,a)
  AND x.severity='WARNING' AND x.outcome='FAIL';
 UPDATE finance.dossier SET status='READY',version=version+1,updated_at=GREATEST(updated_at,clock_timestamp())
  WHERE tenant_id=t AND company_id=c AND id=d;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
  VALUES(t,c,cmd,a,cmd,corr,d,'DOSSIER_READY');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
  VALUES(t,c,cmd,cmd,d,'DOSSIER_READY');
 RETURN snap_id;
END $$;

-- Reuse the original lease, requester, scope and current READY checks.
CREATE FUNCTION finance.runtime_export_additional_templates(t uuid,c uuid,j uuid,f bigint,w uuid)
RETURNS TABLE(template_id uuid,template_version bigint,format text,document_id uuid,revision_id uuid,generation bigint,mime text,sha256 text,byte_count bigint,object_version text,content bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT tv.id,tv.version,tv.format,b.id,r.revision_id,b.generation,b.mime,encode(b.sha256_digest,'hex'),b.byte_count,b.object_version,b.synthetic_bytes
 FROM finance.runtime_export_material(t,c,j,f,w) gate
 CROSS JOIN LATERAL jsonb_array_elements(gate.material->'template_plan') WITH ORDINALITY item(pin,ord)
 JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.id)=(t,c,(gate.material->>'snapshot')::uuid)
 JOIN finance.template_version tv ON (tv.tenant_id,tv.company_id,tv.id,tv.policy_id)=(t,c,(item.pin->>'id')::uuid,s.policy_id)
 JOIN finance.snapshot_member m ON (m.tenant_id,m.company_id,m.snapshot_id,m.resource_id,m.kind)=(t,c,s.id,tv.id,'TEMPLATE')
 JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(t,c,tv.document_id)
 JOIN finance.document_ref r ON (r.tenant_id,r.company_id,r.id)=(t,c,b.id)
 WHERE item.ord>1 AND tv.state='PUBLISHED' AND b.scan_state='CLEAN'
 AND (tv.version,tv.format,encode(tv.source_digest,'hex'))=((item.pin->>'version')::bigint,item.pin->>'format',item.pin->>'sha256')
 AND b.sha256_digest=tv.source_digest AND m.digest=tv.source_digest
 ORDER BY item.ord
$$;
ALTER FUNCTION finance.runtime_export_additional_templates(uuid,uuid,uuid,bigint,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_export_additional_templates(uuid,uuid,uuid,bigint,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_export_additional_templates(uuid,uuid,uuid,bigint,uuid) TO finance_job_worker;

-- Even a legacy/external adapter cannot mark an incomplete multi-template
-- package READY. The existing worker manifest digest and lease checks remain.
CREATE FUNCTION finance.package_complete_template_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE plan jsonb; originals jsonb; item jsonb; ord bigint; stem text; fmt text;
 names text[]:=ARRAY['request.pdf','evidence-manifest.json','originals-index.json','bundle.zip','bundle-manifest.json'];
 actual text[];
BEGIN
 IF NEW.state<>'READY' THEN RETURN NEW; END IF;
 SELECT s.export_material->'template_plan',s.export_material->'documents' INTO plan,originals
 FROM finance.dossier_snapshot s WHERE (s.tenant_id,s.company_id,s.id)=(NEW.tenant_id,NEW.company_id,NEW.snapshot_id);
 IF plan IS NULL OR jsonb_array_length(plan)<=1 THEN RETURN NEW; END IF;
 IF NEW.artifact_manifest IS NULL OR NEW.artifact_fence IS NULL THEN
  RAISE EXCEPTION 'verified multi-template receipt required' USING ERRCODE='23514'; END IF;
 FOR item,ord IN SELECT p,n FROM jsonb_array_elements(plan) WITH ORDINALITY z(p,n) LOOP
  stem:=CASE WHEN ord=1 THEN 'request' ELSE 'template-'||lpad(ord::text,2,'0') END;
  fmt:=lower(item->>'format');
  IF fmt NOT IN ('docx','xlsx','pdf') THEN RAISE EXCEPTION 'invalid sealed template format' USING ERRCODE='23514'; END IF;
  IF ord>1 THEN names:=array_append(names,stem||'.pdf'); END IF;
  IF fmt<>'pdf' THEN names:=array_append(names,stem||'.'||fmt); END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(originals) LOOP
  fmt:=CASE item->>'mime'
   WHEN 'application/pdf' THEN 'pdf' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png'
   WHEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' THEN 'docx'
   WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN 'xlsx' END;
  IF fmt IS NULL THEN RAISE EXCEPTION 'invalid original mime' USING ERRCODE='23514'; END IF;
  names:=array_append(names,'original-'||(item->>'id')||'.'||fmt);
 END LOOP;
 SELECT array_agg(x->>'name' ORDER BY x->>'name' COLLATE "C") INTO actual FROM jsonb_array_elements(NEW.artifact_manifest) x;
 IF actual IS DISTINCT FROM ARRAY(SELECT n FROM unnest(names) n ORDER BY n COLLATE "C")
 THEN RAISE EXCEPTION 'incomplete template set receipt' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER package_complete_template_set_guard BEFORE UPDATE ON finance.package
 FOR EACH ROW EXECUTE FUNCTION finance.package_complete_template_set_guard();
