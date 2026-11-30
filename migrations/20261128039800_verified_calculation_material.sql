-- Store only verified, source-bound calculation material. Never trust a
-- financial preview or user form assertion as an accounting fact.
ALTER TABLE finance.check_run ADD COLUMN calculation_material jsonb
 CHECK(calculation_material IS NULL OR (jsonb_typeof(calculation_material)='object' AND octet_length(calculation_material::text)<=1048576));

CREATE FUNCTION finance.calculation_fact(facts jsonb,field_path text,cur text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE item jsonb; n integer;
BEGIN
 IF jsonb_typeof(facts) IS DISTINCT FROM 'array' THEN RETURN NULL; END IF;
 SELECT count(*) INTO n FROM jsonb_array_elements(facts) f WHERE f->>'path'=field_path;
 IF n<>1 THEN RETURN NULL; END IF;
 SELECT f INTO item FROM jsonb_array_elements(facts) f WHERE f->>'path'=field_path;
 IF item->>'verified' IS DISTINCT FROM 'true' OR item->>'currency' IS DISTINCT FROM cur
 OR item->>'value' IS NULL OR item->>'value' !~ '^[0-9]{1,20}([.][0-9]{1,8})?$'
 OR jsonb_typeof(item->'evidence') IS DISTINCT FROM 'array' OR jsonb_array_length(item->'evidence')=0
 THEN RETURN NULL; END IF;
 RETURN item;
END $$;
REVOKE ALL ON FUNCTION finance.calculation_fact(jsonb,text,text) FROM PUBLIC;
ALTER FUNCTION finance.calculation_fact(jsonb,text,text) OWNER TO finance_workflow_writer;

CREATE FUNCTION finance.verified_calculation_material(t uuid,c uuid,d uuid,rev uuid,pid uuid,v bigint,facts jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; hold_id uuid; hold finance.reservation%ROWTYPE; mat jsonb;
 requested jsonb; cap jsonb; applied jsonb; extra jsonb; total jsonb; currency_field jsonb;
 row_data jsonb; amount numeric; extra_amount numeric; total_amount numeric; cur text;
 output jsonb; items jsonb; available_row jsonb; advance_cap jsonb; advance_consumed jsonb; advance_held jsonb;
BEGIN
 IF (t,c) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company()) THEN RETURN NULL; END IF;
 SELECT * INTO ds FROM finance.dossier z WHERE (z.tenant_id,z.company_id,z.id,z.version)=(t,c,d,v);
 IF NOT FOUND THEN RETURN NULL; END IF;
 hold_id:=finance.current_bound_reservation(t,c,d,rev,pid,v);
 IF hold_id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO STRICT hold FROM finance.reservation z WHERE (z.tenant_id,z.company_id,z.id)=(t,c,hold_id);
 cur:=hold.currency;
 requested:=finance.calculation_fact(facts,'finance.requested',cur);
 cap:=finance.calculation_fact(facts,'finance.payable_cap',cur);
 IF requested IS NULL OR cap IS NULL OR (requested->>'value')::numeric<>hold.amount OR hold.amount>(cap->>'value')::numeric
 THEN RETURN NULL; END IF;
 mat:=finance.bound_finance_material(t,c,d,rev,pid,v,hold.resource_ids);
 IF mat IS NULL OR sha256(convert_to(mat::text,'UTF8')) IS DISTINCT FROM hold.binding_material_hash THEN RETURN NULL; END IF;
 amount:=hold.amount;
 output:=jsonb_build_object('schema','finance.calculation.verified.v1','kind',ds.kind,'currency',cur,
  'reservation_id',hold_id,'reserved_amount',amount::text,'payable_cap',cap->>'value',
  'approval_amount',amount::text,'approval_basis','verified_reserved_request',
  'financial_digest',encode(sha256(convert_to(facts::text,'UTF8')),'hex'),
  'binding_digest',encode(hold.binding_material_hash,'hex'),'verified',true,'ledger_effect',false,
  'source_fields',mat->'fields','resource_allocations',mat->'resources');
 IF ds.kind='SETTLEMENT' THEN
  SELECT f INTO applied FROM jsonb_array_elements(mat->'fields') f WHERE f->>'path'='advance_settlement.applied';
  SELECT f INTO extra FROM jsonb_array_elements(mat->'fields') f WHERE f->>'path'='advance_settlement.extra';
  SELECT f INTO total FROM jsonb_array_elements(mat->'fields') f WHERE f->>'path'='advance_settlement.requested';
  SELECT f INTO currency_field FROM jsonb_array_elements(mat->'fields') f WHERE f->>'path'='advance_settlement.currency';
  IF currency_field->>'value' IS DISTINCT FROM cur OR currency_field->>'verified' IS DISTINCT FROM 'true' THEN RETURN NULL; END IF;
  FOR row_data IN SELECT value FROM jsonb_array_elements(jsonb_build_array(applied,extra,total)) LOOP
   IF row_data->>'verified' IS DISTINCT FROM 'true' OR row_data->>'document' IS DISTINCT FROM currency_field->>'document'
    OR row_data->>'value' IS NULL OR row_data->>'value' !~ '^[0-9]{1,20}([.][0-9]{1,8})?$'
    OR jsonb_typeof(row_data->'evidence') IS DISTINCT FROM 'array' OR jsonb_array_length(row_data->'evidence')=0 THEN RETURN NULL; END IF;
  END LOOP;
  extra_amount:=(extra->>'value')::numeric; total_amount:=(total->>'value')::numeric;
  IF (applied->>'value')::numeric<>amount OR total_amount<>amount+extra_amount OR total_amount>=1e20::numeric THEN RETURN NULL; END IF;
  available_row:=finance.calculation_fact(facts,'advance.remaining',cur);
  advance_cap:=finance.calculation_fact(facts,'advance.cap',cur);
  advance_consumed:=finance.calculation_fact(facts,'advance.consumed',cur);
  advance_held:=finance.calculation_fact(facts,'advance.other_holds',cur);
  IF available_row IS NULL OR advance_cap IS NULL OR advance_consumed IS NULL OR advance_held IS NULL
   OR (advance_cap->>'value')::numeric-(advance_consumed->>'value')::numeric-(advance_held->>'value')::numeric<>(available_row->>'value')::numeric
   OR amount>(available_row->>'value')::numeric THEN RETURN NULL; END IF;
  output:=output||jsonb_build_object('approval_amount',total_amount::text,'approval_basis','verified_settlement_requested',
   'settlement_requested',total_amount::text,'advance_applied',amount::text,'extra_payment_proposed',extra_amount::text,
   'advance_available_before',available_row->>'value',
   'advance_outstanding_if_applied',((advance_cap->>'value')::numeric-(advance_consumed->>'value')::numeric-amount)::text,
   'refund_due',NULL,'refund_status','requires_verified_full_settlement_and_external_confirmation');
 END IF;
 IF octet_length(output::text)>1048576 THEN RETURN NULL; END IF;
 RETURN output;
END $$;
ALTER FUNCTION finance.verified_calculation_material(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.verified_calculation_material(uuid,uuid,uuid,uuid,uuid,bigint,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION finance.complete_preflight_with_rules(t uuid,c uuid,j uuid,f bigint,w uuid,material jsonb,results jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_material jsonb; p finance.preflight_request%ROWTYPE; result jsonb; rule jsonb; evidence uuid[]; seen uuid[]:=ARRAY[]::uuid[]; structural jsonb:='[]'::jsonb; item record; outcome text; detail text; blocked boolean; revision_version bigint; affected bigint; digest bytea; form_pin record; saved_form finance.revision_form_value%ROWTYPE; form_material jsonb; approved jsonb:='[]'::jsonb; supplemental jsonb; calculation jsonb; typed boolean;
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

 -- Supplemental rules are structural checks, not waivable DSL rules.
 supplemental:=finance.evaluate_type_document_requirements(t,c,p.dossier_id,p.revision_id,p.dossier_version,material->'fields');
 structural:=structural||supplemental;
 SELECT ds.dossier_type_version_id IS NOT NULL INTO STRICT typed FROM finance.dossier ds WHERE (ds.tenant_id,ds.company_id,ds.id)=(t,c,p.dossier_id);
 IF typed THEN
  calculation:=finance.verified_calculation_material(t,c,p.dossier_id,p.revision_id,p.policy_id,p.dossier_version,material->'financial');
  structural:=structural||jsonb_build_array(jsonb_build_object('key','financial.calculation','severity','BLOCK',
   'outcome',CASE WHEN calculation IS NULL THEN 'UNKNOWN' ELSE 'PASS' END,
   'detail',CASE WHEN calculation IS NULL THEN 'VERIFIED_CALCULATION_UNAVAILABLE' ELSE 'VERIFIED_CALCULATION_BOUND' END,
   'calculation',calculation));
 END IF;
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
 INSERT INTO finance.check_run(tenant_id,company_id,id,dossier_id,revision_id,dossier_version,actor_id,policy_id,business_day,input_hash,blocked,financial_digest,document_requirements_digest,calculation_material)
 VALUES(t,c,p.run_id,p.dossier_id,p.revision_id,revision_version,p.actor_id,p.policy_id,p.business_day,digest,blocked,sha256(convert_to((material->'financial')::text,'UTF8')),sha256(convert_to(supplemental::text,'UTF8')),calculation);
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

CREATE OR REPLACE FUNCTION finance.workflow_ready(
 t uuid,c uuid,d uuid,v bigint,a uuid,check_id uuid,snap_id uuid,cmd uuid,corr uuid
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; rev uuid; cr finance.check_run%ROWTYPE;
 policy_row finance.policy_version%ROWTYPE; form_row finance.form_version%ROWTYPE;
 template_row finance.template_version%ROWTYPE; reservation_id uuid; manifest bytea; ack_manifest jsonb; render_material jsonb; saved_form finance.revision_form_value%ROWTYPE; waiver_manifest jsonb; fresh_risks jsonb; template_plan jsonb; supplemental jsonb; calculation jsonb;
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

 -- Include exact decision receipts in the same canonical snapshot digest.
 IF ds.dossier_type_version_id IS NOT NULL THEN
  render_material:=render_material||jsonb_build_object('dossier_type_version',ds.dossier_type_version_id,
   'approval_receipts',finance.sealed_approval_receipts(t,c,d,check_id));
 END IF;
 supplemental:=finance.evaluate_type_document_requirements(t,c,d,rev,v,finance.current_risk_fields(t,c,d,rev,v));
 IF jsonb_array_length(supplemental)>0 THEN
  IF cr.document_requirements_digest IS DISTINCT FROM sha256(convert_to(supplemental::text,'UTF8'))
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(supplemental) q WHERE q->>'severity'='BLOCK' AND q->>'outcome' NOT IN ('PASS','NOT_APPLICABLE'))
   THEN RAISE EXCEPTION 'supplemental document requirements changed or incomplete' USING ERRCODE='23514'; END IF;
  render_material:=render_material||jsonb_build_object('supplemental_document_requirements',supplemental);
 END IF;
 IF ds.dossier_type_version_id IS NOT NULL THEN
  calculation:=finance.verified_calculation_material(t,c,d,rev,cr.policy_id,v,finance.runtime_verified_financial_facts(t,c,d,rev,cr.policy_id,v));
  IF calculation IS NULL OR calculation IS DISTINCT FROM cr.calculation_material THEN
   RAISE EXCEPTION 'verified calculation changed; repeat preflight' USING ERRCODE='23514'; END IF;
  render_material:=render_material||jsonb_build_object('financial_calculation',calculation);
 END IF;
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

CREATE OR REPLACE FUNCTION finance.approval_context(t uuid,c uuid,d uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; x finance.dossier_type_version%ROWTYPE;
 cr finance.check_run%ROWTYPE; rev uuid; dept uuid; hold finance.reservation%ROWTYPE;
 stage jsonb; stages jsonb:='[]'; digest bytea; approval_amount numeric;
BEGIN
 SELECT * INTO ds FROM finance.dossier z WHERE (z.tenant_id,z.company_id,z.id)=(t,c,d);
 IF NOT FOUND OR ds.status<>'REVIEWABLE' OR ds.dossier_type_version_id IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO STRICT x FROM finance.dossier_type_version z WHERE (z.tenant_id,z.company_id,z.id)=(t,c,ds.dossier_type_version_id);
 IF jsonb_array_length(x.approval_stages)=0 OR NOT finance.dossier_type_runtime_compatible(t,c,x.id) THEN RETURN NULL; END IF;
 SELECT dr.id INTO STRICT rev FROM finance.dossier_revision dr WHERE (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(t,c,d,ds.revision);
 SELECT * INTO cr FROM finance.check_run z WHERE (z.tenant_id,z.company_id,z.dossier_id,z.revision_id,z.dossier_version)=(t,c,d,rev,ds.version)
 ORDER BY z.created_at DESC,z.id DESC LIMIT 1;
 IF NOT FOUND OR cr.blocked OR cr.actor_id<>ds.owner_id OR cr.policy_id IS DISTINCT FROM x.policy_id OR cr.financial_digest IS NULL
 OR cr.business_day<>(statement_timestamp() AT TIME ZONE 'UTC')::date THEN RETURN NULL; END IF;
 IF (SELECT count(*) FROM finance.reservation r WHERE (r.tenant_id,r.company_id,r.revision_id,r.binding_policy_id)=(t,c,rev,x.policy_id)
  AND r.state='RESERVED' AND r.remaining=r.amount AND r.binding_version<=ds.version)<>1 THEN RETURN NULL; END IF;
 SELECT * INTO hold FROM finance.reservation r WHERE (r.tenant_id,r.company_id,r.revision_id,r.binding_policy_id)=(t,c,rev,x.policy_id)
  AND r.state='RESERVED' AND r.remaining=r.amount AND r.binding_version<=ds.version;
 IF cr.calculation_material IS NULL OR cr.calculation_material->>'reservation_id' IS DISTINCT FROM hold.id::text
 OR cr.calculation_material->>'currency' IS DISTINCT FROM hold.currency
 OR cr.calculation_material->>'financial_digest' IS DISTINCT FROM encode(cr.financial_digest,'hex')
 OR (cr.calculation_material->>'reserved_amount')::numeric IS DISTINCT FROM hold.amount
 THEN RETURN NULL; END IF;
 approval_amount:=(cr.calculation_material->>'approval_amount')::numeric;
 IF approval_amount IS NULL OR approval_amount<hold.amount THEN RETURN NULL; END IF;
 SELECT sd.department_id INTO dept FROM finance.staff_department sd JOIN finance.organization_unit u ON
 (u.tenant_id,u.company_id,u.id)=(sd.tenant_id,sd.company_id,sd.department_id)
 WHERE (sd.tenant_id,sd.company_id,sd.actor_id)=(t,c,ds.owner_id) AND sd.active AND sd.is_primary AND u.active AND u.kind='DEPARTMENT';
 FOR stage IN SELECT value FROM jsonb_array_elements(x.approval_stages) LOOP
  IF stage->'minimum'<>'null'::jsonb THEN
   IF stage->'minimum'->>'currency' IS DISTINCT FROM hold.currency THEN RETURN NULL; END IF;
   IF approval_amount<(stage->'minimum'->>'amount')::numeric THEN CONTINUE; END IF;
  END IF;
  IF stage->>'department_mode'='dossier' AND dept IS NULL THEN RETURN NULL; END IF;
  stages:=stages||jsonb_build_array(stage);
 END LOOP;
 digest:=sha256(convert_to(jsonb_build_array(x.id,rev,ds.version,cr.id,encode(cr.input_hash,'hex'),encode(cr.financial_digest,'hex'),hold.id,hold.amount,hold.currency,cr.calculation_material,dept,stages)::text,'UTF8'));
 RETURN jsonb_build_object('dossier_id',d,'code',ds.code,'owner_id',ds.owner_id,'revision_id',rev,'type_id',x.id,'type_name',x.name,
  'policy_id',x.policy_id,'version',ds.version,'check_id',cr.id,'financial_digest',encode(cr.financial_digest,'hex'),
  'digest',encode(digest,'hex'),'department_id',dept,'amount',approval_amount::text,'held_amount',hold.amount::text,'approval_basis',cr.calculation_material->>'approval_basis','currency',hold.currency,'stages',stages);
END $$;

CREATE OR REPLACE FUNCTION finance.runtime_approval_decide(t uuid,c uuid,a uuid,d uuid,expected_digest text,code text,verdict text,why text,idem text,i uuid,cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; ctx jsonb; stage jsonb; progress integer; digest bytea; previous finance.dossier_approval_decision%ROWTYPE; fresh jsonb; calculation jsonb;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL OR i IS NULL OR cmd IS NULL OR corr IS NULL
 OR expected_digest IS NULL OR expected_digest!~'^[0-9a-f]{64}$' OR code IS NULL OR code!~'^[A-Z][A-Z0-9_]{0,63}$'
 OR verdict IS NULL OR verdict NOT IN ('APPROVE','RETURN','REJECT') OR why IS NULL OR btrim(why)='' OR octet_length(why)>2048 OR why~'[[:cntrl:]]'
 OR idem IS NULL OR idem!~'^[A-Za-z0-9._~-]{1,128}$' THEN RAISE EXCEPTION 'invalid approval command' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'finance approver required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.approval.request/v1/'||t||'/'||c||'/'||a||'/'||idem,0));
 digest:=sha256(convert_to(jsonb_build_array(d,expected_digest,code,verdict,why)::text,'UTF8'));
 SELECT * INTO previous FROM finance.dossier_approval_decision z WHERE (z.tenant_id,z.company_id,z.actor_id,z.request_key)=(t,c,a,idem);
 IF FOUND THEN
  IF previous.request_hash<>digest THEN RAISE EXCEPTION 'approval replay conflict' USING ERRCODE='23505'; END IF;
  RETURN previous.id;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier/v1/'||t||'/'||c||'/'||d,0));
 SELECT * INTO ds FROM finance.dossier z WHERE (z.tenant_id,z.company_id,z.id)=(t,c,d) FOR UPDATE;
 IF NOT FOUND OR ds.owner_id=a THEN RAISE EXCEPTION 'independent decision required' USING ERRCODE='42501'; END IF;
 PERFORM finance.prototype_policy_lock(t,c,ds.kind);
 ctx:=finance.approval_context(t,c,d);
 IF ctx IS NULL OR ctx->>'digest' IS DISTINCT FROM expected_digest THEN RAISE EXCEPTION 'approval facts changed' USING ERRCODE='23514'; END IF;
 progress:=finance.approval_progress(t,c,ctx);
 IF progress<0 OR progress>=jsonb_array_length(ctx->'stages') THEN RAISE EXCEPTION 'approval chain not pending' USING ERRCODE='23514'; END IF;
 stage:=ctx->'stages'->progress;
 IF stage->>'code' IS DISTINCT FROM code OR NOT finance.approval_stage_eligible(t,c,a,ds.owner_id,(ctx->>'department_id')::uuid,stage)
 OR EXISTS(SELECT 1 FROM finance.dossier_approval_decision z WHERE (z.tenant_id,z.company_id,z.dossier_id,z.check_id,z.facts_digest,z.actor_id)=
 (t,c,d,(ctx->>'check_id')::uuid,decode(expected_digest,'hex'),a))
 THEN RAISE EXCEPTION 'approval stage authority' USING ERRCODE='42501'; END IF;
 fresh:=finance.runtime_verified_financial_facts(t,c,d,(ctx->>'revision_id')::uuid,(ctx->>'policy_id')::uuid,ds.version);
 calculation:=finance.verified_calculation_material(t,c,d,(ctx->>'revision_id')::uuid,(ctx->>'policy_id')::uuid,ds.version,fresh);
 IF calculation IS NULL OR (calculation->>'approval_amount')::numeric IS DISTINCT FROM (ctx->>'amount')::numeric
 OR (calculation->>'reserved_amount')::numeric IS DISTINCT FROM (ctx->>'held_amount')::numeric
 OR calculation IS DISTINCT FROM (SELECT cr.calculation_material FROM finance.check_run cr WHERE (cr.tenant_id,cr.company_id,cr.id)=(t,c,(ctx->>'check_id')::uuid))
 THEN RAISE EXCEPTION 'calculation changed; repeat preflight' USING ERRCODE='23514'; END IF;
 IF sha256(convert_to(fresh::text,'UTF8')) IS DISTINCT FROM decode(ctx->>'financial_digest','hex')
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(fresh) f WHERE f->>'path'='finance.requested' AND f->>'verified'='true'
 AND f->>'currency'=ctx->>'currency' AND (f->>'value')::numeric=(ctx->>'held_amount')::numeric)
 OR finance.approval_context(t,c,d) IS DISTINCT FROM ctx
 THEN RAISE EXCEPTION 'financial facts changed; repeat preflight' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.dossier_approval_decision(tenant_id,company_id,id,dossier_id,revision_id,type_id,check_id,dossier_version,facts_digest,stage_code,stage_order,actor_id,decision,reason,request_key,request_hash,command_id,correlation_id)
 VALUES(t,c,i,d,(ctx->>'revision_id')::uuid,(ctx->>'type_id')::uuid,(ctx->>'check_id')::uuid,ds.version,decode(expected_digest,'hex'),code,progress+1,a,verdict,why,idem,digest,cmd,corr);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,i,'DOSSIER_APPROVAL_DECIDED');
 RETURN i;
END $$;

CREATE OR REPLACE FUNCTION finance.dossier_type_runtime_compatible(t uuid,c uuid,i uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT EXISTS(
  SELECT 1 FROM finance.dossier_type_version x
  JOIN finance.policy_version p ON (p.tenant_id,p.company_id,p.id,p.dossier_kind)=(x.tenant_id,x.company_id,x.policy_id,x.kind)
  JOIN finance.workflow_version w ON (w.tenant_id,w.company_id,w.id,w.policy_id)=(x.tenant_id,x.company_id,x.workflow_version_id,x.policy_id)
  WHERE (x.tenant_id,x.company_id,x.id)=(t,c,i) AND (t,c)=(finance.scope_tenant(),finance.scope_company())
  AND NOT x.archived AND p.state='PUBLISHED' AND w.state='PUBLISHED'
  AND x.policy_id=finance.prototype_effective_policy(t,c,x.kind,(clock_timestamp() AT TIME ZONE 'UTC')::date)
  AND x.form_version_id=(SELECT f.id FROM finance.form_version f WHERE (f.tenant_id,f.company_id,f.policy_id)=(t,c,x.policy_id) AND f.state='PUBLISHED' ORDER BY f.version DESC,f.id DESC LIMIT 1)
  AND cardinality(x.template_version_ids)>0
  AND x.template_version_ids = ARRAY(SELECT tv.id FROM finance.template_version tv WHERE (tv.tenant_id,tv.company_id,tv.policy_id)=(t,c,x.policy_id) AND tv.state='PUBLISHED' ORDER BY (tv.id<>(SELECT primary_tv.id FROM finance.template_version primary_tv WHERE (primary_tv.tenant_id,primary_tv.company_id,primary_tv.policy_id)=(t,c,x.policy_id) AND primary_tv.state='PUBLISHED' ORDER BY primary_tv.version DESC,primary_tv.id DESC LIMIT 1)),tv.name,tv.id)
 )
$$;


-- Only the owner can read the last check's calculation. It is a point-in-time
-- projection, not a statement that balances remain available now.
CREATE FUNCTION finance.runtime_dossier_calculation(t uuid,c uuid,a uuid,d uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; rev uuid; cr finance.check_run%ROWTYPE; snapshot_material jsonb;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='REQUESTER' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'calculation read authority' USING ERRCODE='42501'; END IF;
 SELECT * INTO ds FROM finance.dossier z WHERE (z.tenant_id,z.company_id,z.id,z.owner_id)=(t,c,d,a);
 IF NOT FOUND THEN RAISE EXCEPTION 'calculation owner' USING ERRCODE='42501'; END IF;
 SELECT dr.id INTO STRICT rev FROM finance.dossier_revision dr WHERE (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(t,c,d,ds.revision);
 SELECT * INTO cr FROM finance.check_run z WHERE (z.tenant_id,z.company_id,z.dossier_id,z.revision_id,z.actor_id)=(t,c,d,rev,a)
 ORDER BY z.created_at DESC,z.id DESC LIMIT 1;
 RETURN jsonb_build_object('check_id',cr.id,'revision_id',rev,'version',cr.dossier_version,'blocked',cr.blocked,
 'same_version',COALESCE(cr.dossier_version=ds.version,false),'point_in_time',true,
 'calculation',cr.calculation_material-ARRAY['source_fields','resource_allocations']);
END $$;
ALTER FUNCTION finance.runtime_dossier_calculation(uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_dossier_calculation(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_dossier_calculation(uuid,uuid,uuid,uuid) TO finance_runtime;

CREATE FUNCTION finance.guard_snapshot_calculation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE material jsonb; typed uuid;
BEGIN
 SELECT ds.dossier_type_version_id INTO typed FROM finance.dossier ds WHERE (ds.tenant_id,ds.company_id,ds.id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_id);
 IF typed IS NULL THEN RETURN NEW; END IF;
 SELECT cr.calculation_material INTO material FROM finance.check_run cr WHERE (cr.tenant_id,cr.company_id,cr.id,cr.dossier_id,cr.revision_id)=(NEW.tenant_id,NEW.company_id,NEW.check_run_id,NEW.dossier_id,NEW.revision_id) AND NOT cr.blocked;
 IF material IS NULL OR NEW.export_material->'financial_calculation' IS DISTINCT FROM material
 OR material->>'reservation_id' IS DISTINCT FROM NEW.reservation_id::text
 THEN RAISE EXCEPTION 'invalid sealed calculation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION finance.guard_snapshot_calculation() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.guard_snapshot_calculation() FROM PUBLIC;
CREATE TRIGGER snapshot_calculation_guard BEFORE INSERT ON finance.dossier_snapshot
 FOR EACH ROW EXECUTE FUNCTION finance.guard_snapshot_calculation();
