-- Same-digest re-evaluation only; original FAIL rows retained.
CREATE OR REPLACE FUNCTION finance.complete_preflight_with_rules(t uuid,c uuid,j uuid,f bigint,w uuid,material jsonb,results jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_material jsonb; p finance.preflight_request%ROWTYPE; result jsonb; rule jsonb; evidence uuid[]; seen uuid[]:=ARRAY[]::uuid[]; structural jsonb:='[]'::jsonb; item record; outcome text; detail text; blocked boolean; revision_version bigint; affected bigint; digest bytea; form_pin record; saved_form finance.revision_form_value%ROWTYPE; form_material jsonb; approved jsonb:='[]'::jsonb;
BEGIN
 current_material:=finance.runtime_preflight_rule_material(t,c,j,f,w);
 IF current_material IS DISTINCT FROM material OR jsonb_typeof(results) IS DISTINCT FROM 'array'
 OR jsonb_array_length(results)<>jsonb_array_length(material->'rules') OR octet_length(results::text)>2097152
 THEN RAISE EXCEPTION 'stale rule evaluation' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT p FROM finance.preflight_request WHERE (tenant_id,company_id,job_id)=(t,c,j);
 -- Evaluate current structural evidence, not fixed prototype outcomes.
 -- A clean blob must correspond to the exact finalized generation and digest.
 structural:=structural||jsonb_build_array(jsonb_build_object('key','policy.effective','outcome','PASS','severity','BLOCK','detail','PUBLISHED_POLICY_FOUND'));
 FOR item IN SELECT document_kind,mandatory FROM finance.checklist_item
 WHERE (tenant_id,company_id,policy_id)=(t,c,p.policy_id) ORDER BY document_kind LOOP
  IF EXISTS(SELECT 1 FROM finance.upload_intent u JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(u.tenant_id,u.company_id,u.id)
   WHERE (u.tenant_id,u.company_id,u.dossier_id,u.revision_id,u.actor_id,u.document_kind)=(t,c,p.dossier_id,p.revision_id,p.actor_id,item.document_kind)
   AND u.state='FINALIZED' AND b.generation=u.generation AND b.sha256_digest=u.declared_sha256 AND b.scan_state='CLEAN')
   THEN outcome:='PASS'; detail:='CLEAN_DOCUMENT_FOUND';
  ELSIF EXISTS(SELECT 1 FROM finance.upload_intent u WHERE (u.tenant_id,u.company_id,u.dossier_id,u.revision_id,u.document_kind)=(t,c,p.dossier_id,p.revision_id,item.document_kind) AND u.state<>'CANCELLED')
   THEN outcome:='UNKNOWN'; detail:='DOCUMENT_NOT_RELEASED';
  ELSE outcome:='FAIL'; detail:='MISSING_DOCUMENT'; END IF;
  structural:=structural||jsonb_build_array(jsonb_build_object('key','checklist.'||item.document_kind,'outcome',outcome,'severity',CASE WHEN item.mandatory THEN 'BLOCK' ELSE 'WARNING' END,'detail',detail));
 END LOOP;
 IF EXISTS(SELECT 1 FROM finance.upload_intent u LEFT JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(u.tenant_id,u.company_id,u.id)
 WHERE (u.tenant_id,u.company_id,u.dossier_id,u.revision_id)=(t,c,p.dossier_id,p.revision_id) AND u.state<>'CANCELLED'
 AND (u.state<>'FINALIZED' OR b.id IS NULL OR b.generation<>u.generation OR b.sha256_digest<>u.declared_sha256 OR b.scan_state<>'CLEAN'))
 THEN outcome:='UNKNOWN'; detail:='DOCUMENT_NOT_RELEASED'; ELSE outcome:='PASS'; detail:='CLEAN_GENERATIONS_VERIFIED'; END IF;
 structural:=structural||jsonb_build_array(jsonb_build_object('key','scan.release','outcome',outcome,'severity','BLOCK','detail',detail));
 IF jsonb_array_length(material->'rules')=0 OR EXISTS(SELECT 1 FROM finance.policy_clause pc
 WHERE (pc.tenant_id,pc.company_id,pc.policy_id)=(t,c,p.policy_id)
 AND NOT EXISTS(SELECT 1 FROM finance.checklist_item ci WHERE (ci.tenant_id,ci.company_id,ci.policy_id,ci.clause_id)=(t,c,p.policy_id,pc.id))
 AND NOT EXISTS(SELECT 1 FROM finance.rule_version rv WHERE (rv.tenant_id,rv.company_id,rv.policy_id,rv.clause_id)=(t,c,p.policy_id,pc.id) AND rv.state='PUBLISHED')
 AND NOT EXISTS(SELECT 1 FROM finance.policy_critical_field cf WHERE (cf.tenant_id,cf.company_id,cf.policy_id,cf.clause_id)=(t,c,p.policy_id,pc.id)))
 THEN outcome:='UNKNOWN'; detail:='POLICY_RULE_COVERAGE_INCOMPLETE'; ELSE outcome:='PASS'; detail:='PUBLISHED_RULE_COVERAGE_FOUND'; END IF;
 structural:=structural||jsonb_build_array(jsonb_build_object('key','rules.complete','outcome',outcome,'severity','BLOCK','detail',detail));
 IF NOT EXISTS(SELECT 1 FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,p.policy_id) AND pv.criticality_complete)
 THEN outcome:='UNKNOWN'; detail:='NO_APPROVED_CRITICAL_REGISTRY';
 ELSIF EXISTS(SELECT 1 FROM finance.policy_critical_field cf WHERE (cf.tenant_id,cf.company_id,cf.policy_id)=(t,c,p.policy_id)
 AND (SELECT count(*) FROM jsonb_array_elements((material->'fields')||(material->'financial')) fld WHERE fld->>'path'=cf.field_path AND fld->>'verified'='true' AND fld->>'value' IS NOT NULL)<>1)
 THEN outcome:='UNKNOWN'; detail:='CRITICAL_EVIDENCE_INCOMPLETE';
 ELSE outcome:='PASS'; detail:='CRITICAL_EVIDENCE_VERIFIED'; END IF;
 structural:=structural||jsonb_build_array(jsonb_build_object('key','critical.fields','outcome',outcome,'severity','BLOCK','detail',detail));
 IF jsonb_array_length(material->'financial')=0 OR finance.current_bound_reservation(t,c,p.dossier_id,p.revision_id,p.policy_id,p.dossier_version) IS NULL
 THEN outcome:='UNKNOWN'; detail:='NO_VERIFIED_CURRENT_RESERVATION'; ELSE outcome:='PASS'; detail:='SOURCE_BOUND_RESERVATION_VERIFIED'; END IF;
 structural:=structural||jsonb_build_array(jsonb_build_object('key','financial.reservation','outcome',outcome,'severity','BLOCK','detail',detail));

 -- Evaluate user assertions independently from verified document/financial facts.
 SELECT x.form_version_id,x.schema_hash,fv.schema_json INTO form_pin
 FROM finance.revision_form_pin x JOIN finance.form_version fv ON (fv.tenant_id,fv.company_id,fv.id,fv.policy_id)=(x.tenant_id,x.company_id,x.form_version_id,x.policy_id)
 WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id,x.policy_id)=(t,c,p.dossier_id,p.revision_id,p.policy_id)
 AND fv.state='PUBLISHED' AND x.schema_hash=sha256(convert_to(fv.schema_json::text,'UTF8'));
 IF NOT FOUND THEN outcome:='UNKNOWN'; detail:='FORM_PIN_MISSING';
 ELSE
  SELECT x.* INTO saved_form FROM finance.revision_form_value x
  WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id,x.actor_id)=(t,c,p.dossier_id,p.revision_id,p.actor_id)
  ORDER BY x.dossier_version DESC LIMIT 1;
  IF FOUND THEN
   IF saved_form.dossier_version>p.dossier_version OR saved_form.schema_hash<>form_pin.schema_hash
   OR NOT finance.form_values_valid(form_pin.schema_json,saved_form.values_json)
   THEN outcome:='FAIL'; detail:='FORM_ASSERTIONS_INVALID';
   ELSE outcome:='PASS'; detail:='FORM_ASSERTIONS_VALID'; END IF;
  ELSIF EXISTS(SELECT 1 FROM jsonb_array_elements(form_pin.schema_json->'fields') fld
   WHERE COALESCE((fld->>'required')::boolean,false) AND fld->>'source_path' IS NULL)
   THEN outcome:='FAIL'; detail:='FORM_ASSERTIONS_REQUIRED';
  ELSE outcome:='NOT_APPLICABLE'; detail:='NO_REQUIRED_MANUAL_FIELDS'; END IF;
  form_material:=jsonb_build_object('form_id',form_pin.form_version_id,'schema_hash',encode(form_pin.schema_hash,'hex'),
   'receipt_id',saved_form.id,'values_hash',encode(saved_form.values_hash,'hex'),'verified',false);
 END IF;
 structural:=structural||jsonb_build_array(jsonb_build_object('key','form.assertions','outcome',outcome,'severity','BLOCK','detail',detail));
 -- Validate every worker result before writing any check rows.
 digest:=sha256(convert_to(jsonb_build_array(material,structural,results,form_material)::text,'UTF8'));
 -- A repeat evaluation must produce the identical digest and version.
 -- Preserve valid approvals across blocked rechecks of exactly the same
 -- revision/version/digest. Different input or policy cannot inherit them.
 SELECT COALESCE(jsonb_agg(jsonb_build_object('key',q.rule_key,'waiver',q.id,'source',q.run_id,'hash',encode(q.approval_hash,'hex')) ORDER BY q.rule_key),'[]'::jsonb) INTO approved
 FROM (
  SELECT DISTINCT ON (w.rule_key) w.rule_key,w.id,w.run_id,valid.hash AS approval_hash
  FROM finance.waiver w JOIN finance.check_run cr ON (cr.tenant_id,cr.company_id,cr.id)=(w.tenant_id,w.company_id,w.run_id)
  JOIN finance.check_result x ON (x.tenant_id,x.company_id,x.run_id,x.rule_key)=(w.tenant_id,w.company_id,w.run_id,w.rule_key)
  CROSS JOIN LATERAL(SELECT finance.valid_waiver_approval(t,c,w.id,p.dossier_id,p.revision_id,p.policy_id,digest,w.rule_key,x.rule_version) AS hash) valid
  WHERE (w.tenant_id,w.company_id,w.dossier_id,w.revision_id,w.input_hash)=(t,c,p.dossier_id,p.revision_id,digest)
  AND cr.dossier_version=p.dossier_version AND cr.policy_id=p.policy_id AND valid.hash IS NOT NULL
  ORDER BY w.rule_key,w.expires_at DESC,w.id
 ) q;
 blocked:=EXISTS(SELECT 1 FROM jsonb_array_elements(structural) x WHERE x->>'severity'='BLOCK' AND x->>'outcome' NOT IN ('PASS','NOT_APPLICABLE'))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(results) x JOIN LATERAL(SELECT r FROM jsonb_array_elements(material->'rules') r WHERE r->>'id'=x->>'id') rr ON true
 WHERE rr.r->>'severity'='BLOCK' AND x->>'outcome' NOT IN ('PASS','NOT_APPLICABLE')
 AND NOT(x->>'outcome'='FAIL' AND EXISTS(SELECT 1 FROM jsonb_array_elements(approved) ap WHERE ap->>'key'='dsl.'||(rr.r->>'name'))));
 revision_version:=p.dossier_version;
 IF NOT blocked THEN revision_version:=revision_version+1; END IF;
 digest:=sha256(convert_to(jsonb_build_array(material,structural,results,form_material)::text,'UTF8'));
 INSERT INTO finance.check_run(tenant_id,company_id,id,dossier_id,revision_id,dossier_version,actor_id,policy_id,business_day,input_hash,blocked,financial_digest)
 VALUES(t,c,p.run_id,p.dossier_id,p.revision_id,revision_version,p.actor_id,p.policy_id,p.business_day,digest,blocked,sha256(convert_to((material->'financial')::text,'UTF8')));
 FOR item IN SELECT value FROM jsonb_array_elements(structural) LOOP
 INSERT INTO finance.check_result(tenant_id,company_id,run_id,rule_key,outcome,severity,detail_code)
 VALUES(t,c,p.run_id,item.value->>'key',item.value->>'outcome',item.value->>'severity',item.value->>'detail');
 END LOOP;
 FOR result IN SELECT value FROM jsonb_array_elements(results) LOOP
  SELECT value INTO rule FROM jsonb_array_elements(material->'rules') WHERE value->>'id'=result->>'id';
  IF NOT FOUND OR (result->>'version')::bigint IS DISTINCT FROM (rule->>'version')::bigint
  OR (result->>'id')::uuid=ANY(seen) OR result->>'outcome' IS NULL OR result->>'outcome' NOT IN ('PASS','FAIL','UNKNOWN','ERROR','NOT_APPLICABLE')
  OR result->>'detail' IS NULL OR result->>'detail' NOT IN ('RULE_EVALUATED','RULE_COMPILE_ERROR')
  OR jsonb_typeof(result->'evidence') IS DISTINCT FROM 'array' OR jsonb_array_length(result->'evidence')>256
  THEN RAISE EXCEPTION 'invalid rule result' USING ERRCODE='23514'; END IF;
  seen:=array_append(seen,(result->>'id')::uuid);
  SELECT coalesce(array_agg(DISTINCT x::uuid ORDER BY x::uuid),ARRAY[]::uuid[]) INTO evidence FROM jsonb_array_elements_text(result->'evidence') x;
  IF cardinality(evidence)<>jsonb_array_length(result->'evidence') OR EXISTS(
   SELECT 1 FROM unnest(evidence) e WHERE NOT EXISTS(
    SELECT 1 FROM jsonb_array_elements((material->'fields')||(material->'financial')) fld
    CROSS JOIN LATERAL jsonb_array_elements_text(fld->'evidence') ev
    WHERE fld->>'verified'='true' AND ev=e::text))
  THEN RAISE EXCEPTION 'unbound rule evidence' USING ERRCODE='23514'; END IF;
  INSERT INTO finance.check_result(tenant_id,company_id,run_id,rule_key,outcome,severity,detail_code,rule_version,evidence_ids)
  VALUES(t,c,p.run_id,'dsl.'||(rule->>'name'),result->>'outcome',rule->>'severity',result->>'detail',(rule->>'version')::bigint,evidence);
 END LOOP;
 IF NOT blocked THEN
  INSERT INTO finance.check_waiver_binding(tenant_id,company_id,run_id,rule_key,waiver_id,source_run_id,approval_hash)
  SELECT t,c,p.run_id,ap->>'key',(ap->>'waiver')::uuid,(ap->>'source')::uuid,decode(ap->>'hash','hex')
  FROM jsonb_array_elements(approved) ap
  JOIN finance.check_result x ON (x.tenant_id,x.company_id,x.run_id,x.rule_key)=(t,c,p.run_id,ap->>'key')
  WHERE x.outcome='FAIL' AND x.severity='BLOCK';
  UPDATE finance.dossier SET status='REVIEWABLE',version=revision_version,updated_at=GREATEST(updated_at,clock_timestamp())
  WHERE (tenant_id,company_id,id,version)=(t,c,p.dossier_id,p.dossier_version) AND status='DRAFT';
  IF NOT FOUND THEN RAISE EXCEPTION 'stale preflight dossier' USING ERRCODE='23514'; END IF;
 END IF;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,p.run_id,p.actor_id,j,j,p.dossier_id,'SYNTHETIC_PREFLIGHT_CHECKED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(t,c,p.run_id,j,p.dossier_id,'SYNTHETIC_PREFLIGHT_CHECKED');
 UPDATE finance.job SET state='SUCCEEDED',lease_until=NULL,leased_by=NULL
 WHERE (tenant_id,company_id,id,fence,leased_by)=(t,c,j,f,w) AND state='LEASED' AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'stale preflight lease' USING ERRCODE='40001'; END IF;
 UPDATE finance.job_attempt SET state='SUCCEEDED',finished_at=clock_timestamp()
 WHERE (tenant_id,company_id,job_id,fence,worker_id)=(t,c,j,f,w) AND state='ACTIVE';
 IF NOT FOUND THEN RAISE EXCEPTION 'stale attempt' USING ERRCODE='40001'; END IF;
 INSERT INTO finance.inbox(tenant_id,company_id,event_id,fence) VALUES(t,c,j,f);
END $$;

CREATE OR REPLACE FUNCTION finance.workflow_ready(
 t uuid,c uuid,d uuid,v bigint,a uuid,check_id uuid,snap_id uuid,cmd uuid,corr uuid
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; rev uuid; cr finance.check_run%ROWTYPE;
 policy_row finance.policy_version%ROWTYPE; form_row finance.form_version%ROWTYPE;
 template_row finance.template_version%ROWTYPE; reservation_id uuid; manifest bytea; ack_manifest jsonb; render_material jsonb; saved_form finance.revision_form_value%ROWTYPE; waiver_manifest jsonb;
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
 'template',template_row.id,'template_digest',encode(template_row.source_digest,'hex'),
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
      AND x.run_id=s.check_run_id AND x.severity='BLOCK' AND x.outcome NOT IN ('PASS','NOT_APPLICABLE') AND NOT finance.check_waiver_effective(t,c,s.check_run_id,x.rule_key))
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


CREATE OR REPLACE FUNCTION finance.runtime_accounting_readiness(t uuid,c uuid,a uuid,d uuid)
RETURNS TABLE(dossier_id uuid,dossier_version bigint,revision_id uuid,snapshot_id uuid,status text,review_id uuid,
 assigned boolean,independent boolean,handoff_acknowledged boolean,reconciliation_open boolean,
 policy_published boolean,blocking_checks boolean,critical_count bigint,confirmed_count bigint,form_assertions_present boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='ACCOUNTANT' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'accountant required' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT ds.id,ds.version,dr.id,s.id,ds.status,r.id,
 true,ds.owner_id<>a,
 EXISTS(SELECT 1 FROM finance.handoff h WHERE (h.tenant_id,h.company_id,h.snapshot_id)=(t,c,s.id)
 AND h.state='ACKNOWLEDGED' AND h.external_ref IS NOT NULL),
 EXISTS(SELECT 1 FROM finance.reconciliation_case rc JOIN finance.handoff h ON (h.tenant_id,h.company_id,h.id)=(rc.tenant_id,rc.company_id,rc.handoff_id)
 WHERE (h.tenant_id,h.company_id,h.snapshot_id)=(t,c,s.id) AND rc.state<>'RESOLVED'),
 EXISTS(SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id)=(t,c,s.policy_id) AND p.state='PUBLISHED' AND p.criticality_complete),
 (s.check_run_id IS NULL OR EXISTS(SELECT 1 FROM finance.check_result x WHERE (x.tenant_id,x.company_id,x.run_id)=(t,c,s.check_run_id)
 AND x.severity='BLOCK' AND x.outcome NOT IN ('PASS','NOT_APPLICABLE') AND NOT finance.check_waiver_effective(t,c,s.check_run_id,x.rule_key))),
 (SELECT count(*) FROM finance.policy_critical_field pc WHERE (pc.tenant_id,pc.company_id,pc.policy_id)=(t,c,s.policy_id)),
 (SELECT count(DISTINCT cc.field_path) FROM finance.critical_confirmation cc WHERE (cc.tenant_id,cc.company_id,cc.snapshot_id,cc.actor_id)=(t,c,s.id,a)),
 COALESCE(jsonb_typeof(s.export_material->'form_assertions')='object',false)
 FROM finance.dossier ds JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(ds.tenant_id,ds.company_id,ds.id,ds.revision)
 JOIN LATERAL(SELECT ss.* FROM finance.dossier_snapshot ss WHERE (ss.tenant_id,ss.company_id,ss.dossier_id,ss.revision_id)=(t,c,d,dr.id)
 ORDER BY ss.sealed_at DESC,ss.id DESC LIMIT 1) s ON true
 LEFT JOIN finance.accounting_review r ON (r.tenant_id,r.company_id,r.dossier_id,r.snapshot_id,r.reviewer_id)=(t,c,d,s.id,a)
 WHERE (ds.tenant_id,ds.company_id,ds.id)=(t,c,d) AND ds.owner_id<>a
 AND EXISTS(SELECT 1 FROM finance.review_assignment ra WHERE (ra.tenant_id,ra.company_id,ra.dossier_id,ra.revision_id,ra.accountant_id)=(t,c,d,dr.id,a));
END $$;

