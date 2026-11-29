-- E21 advisory near-match, exact money/currency and bounded dates.
-- Seven days is a technical candidate heuristic, not an approved blocking rule.
CREATE FUNCTION finance.risk_iso_date(s text) RETURNS date
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
BEGIN
 IF s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN NULL; END IF;
 RETURN make_date(substring(s,1,4)::integer,substring(s,6,2)::integer,substring(s,9,2)::integer);
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN NULL;
END $$;
CREATE FUNCTION finance.invoice_near_projection(fields jsonb)
RETURNS TABLE(document_id text,supplier_hash bytea,number_hash bytea,amount numeric,currency text,issued date,evidence_ids jsonb)
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 WITH source AS (
 SELECT f->>'document' doc,f->>'path' path,btrim(f->>'value') val,f->'evidence' ev,
  COALESCE((NOT(f ? 'verified') OR f->>'verified'='true'),false) verified
 FROM jsonb_array_elements(fields) f
 WHERE f->>'document' IS NOT NULL AND f->>'path' IN ('invoice.supplier','invoice.number','invoice.total','invoice.currency','invoice.date')
 ), grouped AS (
 SELECT doc,max(val) FILTER(WHERE path='invoice.supplier') supplier,
 max(val) FILTER(WHERE path='invoice.number') num,max(val) FILTER(WHERE path='invoice.total') total,
 max(val) FILTER(WHERE path='invoice.currency') cur,max(val) FILTER(WHERE path='invoice.date') AS invoice_day
 FROM source GROUP BY doc HAVING count(*)=5 AND count(DISTINCT path)=5 AND
 bool_and(verified AND COALESCE(octet_length(val) BETWEEN 1 AND 512,false) AND
 CASE WHEN jsonb_typeof(ev)='array' THEN jsonb_array_length(ev) BETWEEN 1 AND 64 ELSE false END)
 ), typed AS (
 SELECT *,CASE WHEN total ~ '^[0-9]{1,20}([.][0-9]{1,8})?$' THEN total::numeric END AS money,
 finance.risk_iso_date(invoice_day) AS date_value FROM grouped
 )
 SELECT g.doc,sha256(convert_to(g.supplier,'UTF8')),sha256(convert_to(g.num,'UTF8')),g.money,g.cur,g.date_value,
 (SELECT jsonb_agg(DISTINCT x ORDER BY x) FROM source s CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.ev)='array' THEN s.ev ELSE '[]'::jsonb END) x WHERE s.doc=g.doc)
 FROM typed g WHERE g.money>0 AND g.cur ~ '^[A-Z]{3}$' AND g.date_value IS NOT NULL
$$;
ALTER FUNCTION finance.risk_iso_date(text) OWNER TO finance_workflow_writer;
ALTER FUNCTION finance.invoice_near_projection(jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.risk_iso_date(text),finance.invoice_near_projection(jsonb) FROM PUBLIC;

CREATE FUNCTION finance.verified_near_risk(t uuid,c uuid,d uuid,fields jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE hit record;
BEGIN
 IF (t,c) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company()) THEN RAISE EXCEPTION 'risk scope' USING ERRCODE='42501'; END IF;
 SELECT cur.* INTO hit FROM finance.invoice_near_projection(fields) cur
 WHERE jsonb_array_length(cur.evidence_ids)<=64 AND EXISTS(
 SELECT 1 FROM (SELECT s.export_material FROM finance.dossier_snapshot s
 WHERE (s.tenant_id,s.company_id)=(t,c) AND s.dossier_id<>d AND s.export_material IS NOT NULL
 ORDER BY s.sealed_at DESC,s.id DESC LIMIT 1000) history
 CROSS JOIN LATERAL finance.invoice_near_projection(history.export_material->'fields') old
 WHERE old.supplier_hash=cur.supplier_hash AND old.number_hash<>cur.number_hash
 AND old.amount=cur.amount AND old.currency=cur.currency AND abs(old.issued-cur.issued)<=7)
 ORDER BY cur.document_id LIMIT 1;
 IF FOUND THEN RETURN jsonb_build_array(jsonb_build_object('key','risk.invoice_near','outcome','FAIL','severity','WARNING','detail','NEAR_INVOICE_MATCH','evidence',hit.evidence_ids)); END IF;
 RETURN jsonb_build_array(jsonb_build_object('key','risk.invoice_near','outcome','UNKNOWN','severity','INFO','detail','NEAR_MATCH_NOT_ESTABLISHED'));
END $$;
ALTER FUNCTION finance.verified_near_risk(uuid,uuid,uuid,jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.verified_near_risk(uuid,uuid,uuid,jsonb) FROM PUBLIC;
CREATE INDEX risk_recent_seal_lookup ON finance.dossier_snapshot(tenant_id,company_id,sealed_at DESC,id DESC) WHERE export_material IS NOT NULL;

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
 -- Advisory byte-reuse check from exact current CLEAN generations.
 IF finance.current_invoice_byte_reuse(t,c,p.dossier_id,p.revision_id) THEN
  outcome:='FAIL'; detail:='PRIOR_SEALED_INVOICE_BYTE_MATCH';
 ELSE outcome:='PASS'; detail:='NO_PRIOR_SEALED_BYTE_MATCH'; END IF;
 structural:=structural||jsonb_build_array(jsonb_build_object('key','risk.invoice_bytes','outcome',outcome,'severity','WARNING','detail',detail));
 -- Only independently confirmed invoice fields and verified financial facts.
 structural:=structural||finance.verified_risk_findings(t,c,p.dossier_id,material->'fields',material->'financial');
 structural:=structural||finance.verified_near_risk(t,c,p.dossier_id,material->'fields')
 ||jsonb_build_array(jsonb_build_object('key','risk.vendor_bank','outcome','UNKNOWN','severity','INFO','detail','VERIFIED_BANK_SOURCE_UNAVAILABLE'));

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
 INSERT INTO finance.check_result(tenant_id,company_id,run_id,rule_key,outcome,severity,detail_code,evidence_ids)
 VALUES(t,c,p.run_id,item.value->>'key',item.value->>'outcome',item.value->>'severity',item.value->>'detail',
 ARRAY(SELECT x::uuid FROM jsonb_array_elements_text(COALESCE(item.value->'evidence','[]'::jsonb)) x));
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


