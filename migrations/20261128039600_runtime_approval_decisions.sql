-- Ordered additional decisions, bound to an immutable configuration, exact
-- check run, revision, dossier version and financial/department facts.
CREATE TABLE finance.dossier_approval_decision (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 dossier_id uuid NOT NULL,revision_id uuid NOT NULL,type_id uuid NOT NULL,check_id uuid NOT NULL,
 dossier_version bigint NOT NULL CHECK(dossier_version>=0),
 facts_digest bytea NOT NULL CHECK(octet_length(facts_digest)=32),
 stage_code text NOT NULL CHECK(stage_code~'^[A-Z][A-Z0-9_]{0,63}$'),
 stage_order integer NOT NULL CHECK(stage_order BETWEEN 1 AND 16),
 actor_id uuid NOT NULL,decision text NOT NULL CHECK(decision IN ('APPROVE','RETURN','REJECT')),
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>'' AND reason!~'[[:cntrl:]]'),
 request_key text NOT NULL CHECK(request_key~'^[A-Za-z0-9._~-]{1,128}$'),
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 command_id uuid NOT NULL,correlation_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,dossier_id,check_id,facts_digest,stage_order),
 UNIQUE(tenant_id,company_id,dossier_id,check_id,facts_digest,actor_id),
 UNIQUE(tenant_id,company_id,actor_id,request_key),
 FOREIGN KEY(tenant_id,company_id,dossier_id) REFERENCES finance.dossier(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,revision_id) REFERENCES finance.dossier_revision(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,type_id) REFERENCES finance.dossier_type_version(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,check_id) REFERENCES finance.check_run(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
ALTER TABLE finance.dossier_approval_decision ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.dossier_approval_decision FORCE ROW LEVEL SECURITY;
CREATE POLICY dossier_approval_writer ON finance.dossier_approval_decision TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor());
GRANT SELECT,INSERT ON finance.dossier_approval_decision TO finance_workflow_writer;
CREATE TRIGGER dossier_approval_immutable BEFORE UPDATE OR DELETE ON finance.dossier_approval_decision
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
-- These internal reads are never exposed directly to finance_runtime.
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['staff_position','staff_department','staff_role','staff_role_revision','staff_role_assignment','organization_unit'] LOOP
  EXECUTE format('GRANT SELECT ON finance.%I TO finance_workflow_writer',tbl);
  EXECUTE format('CREATE POLICY approval_internal_read ON finance.%I FOR SELECT TO finance_workflow_writer USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())',tbl);
 END LOOP;
END $$;
CREATE FUNCTION finance.approval_stage_eligible(t uuid,c uuid,a uuid,owner_id uuid,dept uuid,stage jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT a<>owner_id AND EXISTS(
  SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
  AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=statement_timestamp()
  AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())
 ) AND EXISTS(
  SELECT 1 FROM finance.staff_department sd
  JOIN finance.staff_position p ON (p.tenant_id,p.company_id,p.id)=(sd.tenant_id,sd.company_id,sd.position_id)
  JOIN finance.organization_unit u ON (u.tenant_id,u.company_id,u.id)=(sd.tenant_id,sd.company_id,sd.department_id)
  JOIN finance.staff_role_assignment ra ON (ra.tenant_id,ra.company_id,ra.actor_id)=(sd.tenant_id,sd.company_id,sd.actor_id)
  JOIN finance.staff_role sr ON (sr.tenant_id,sr.company_id,sr.id,sr.version)=(ra.tenant_id,ra.company_id,ra.role_id,ra.role_version)
  JOIN finance.staff_role_revision rr ON (rr.tenant_id,rr.company_id,rr.role_id,rr.version)=(ra.tenant_id,ra.company_id,ra.role_id,ra.role_version)
  WHERE (sd.tenant_id,sd.company_id,sd.actor_id)=(t,c,a)
  AND sd.active AND p.active AND u.active AND u.kind='DEPARTMENT'
  AND sd.position_id=(stage->>'position_id')::uuid
  AND CASE stage->>'department_mode' WHEN 'dossier' THEN sd.department_id=dept
   WHEN 'fixed' THEN sd.department_id=(stage->>'department_id')::uuid WHEN 'company' THEN true ELSE false END
  AND ra.active AND sr.active AND ra.valid_from<=statement_timestamp()
  AND (ra.valid_until IS NULL OR ra.valid_until>statement_timestamp())
  AND (ra.department_id IS NULL OR ra.department_id=sd.department_id)
  AND 'APPROVE_ASSIGNED'=ANY(rr.capabilities)
 )
$$;
ALTER FUNCTION finance.approval_stage_eligible(uuid,uuid,uuid,uuid,uuid,jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.approval_stage_eligible(uuid,uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC;

-- Read-only plan for the latest unblocked check. No live financial calculation
-- in list queries. Decision and seal independently reverify the financial facts.
CREATE FUNCTION finance.approval_context(t uuid,c uuid,d uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; x finance.dossier_type_version%ROWTYPE;
 cr finance.check_run%ROWTYPE; rev uuid; dept uuid; hold finance.reservation%ROWTYPE;
 stage jsonb; stages jsonb:='[]'; digest bytea;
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
 SELECT sd.department_id INTO dept FROM finance.staff_department sd JOIN finance.organization_unit u ON
 (u.tenant_id,u.company_id,u.id)=(sd.tenant_id,sd.company_id,sd.department_id)
 WHERE (sd.tenant_id,sd.company_id,sd.actor_id)=(t,c,ds.owner_id) AND sd.active AND sd.is_primary AND u.active AND u.kind='DEPARTMENT';
 FOR stage IN SELECT value FROM jsonb_array_elements(x.approval_stages) LOOP
  IF stage->'minimum'<>'null'::jsonb THEN
   IF stage->'minimum'->>'currency' IS DISTINCT FROM hold.currency THEN RETURN NULL; END IF;
   IF hold.amount<(stage->'minimum'->>'amount')::numeric THEN CONTINUE; END IF;
  END IF;
  IF stage->>'department_mode'='dossier' AND dept IS NULL THEN RETURN NULL; END IF;
  stages:=stages||jsonb_build_array(stage);
 END LOOP;
 digest:=sha256(convert_to(jsonb_build_array(x.id,rev,ds.version,cr.id,encode(cr.input_hash,'hex'),encode(cr.financial_digest,'hex'),hold.id,hold.amount,hold.currency,dept,stages)::text,'UTF8'));
 RETURN jsonb_build_object('dossier_id',d,'code',ds.code,'owner_id',ds.owner_id,'revision_id',rev,'type_id',x.id,'type_name',x.name,
  'policy_id',x.policy_id,'version',ds.version,'check_id',cr.id,'financial_digest',encode(cr.financial_digest,'hex'),
  'digest',encode(digest,'hex'),'department_id',dept,'amount',hold.amount::text,'currency',hold.currency,'stages',stages);
END $$;
ALTER FUNCTION finance.approval_context(uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.approval_context(uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION finance.approval_progress(t uuid,c uuid,ctx jsonb) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE r finance.dossier_approval_decision%ROWTYPE; n integer:=0;
BEGIN
 IF EXISTS(SELECT 1 FROM finance.dossier_approval_decision z WHERE (z.tenant_id,z.company_id,z.dossier_id,z.revision_id,z.type_id)=(t,c,(ctx->>'dossier_id')::uuid,(ctx->>'revision_id')::uuid,(ctx->>'type_id')::uuid) AND z.decision IN ('RETURN','REJECT')) THEN RETURN -1; END IF;
 FOR r IN SELECT * FROM finance.dossier_approval_decision z WHERE
  (z.tenant_id,z.company_id,z.dossier_id,z.check_id,z.facts_digest)=(t,c,(ctx->>'dossier_id')::uuid,(ctx->>'check_id')::uuid,decode(ctx->>'digest','hex'))
  ORDER BY z.stage_order
 LOOP
  n:=n+1;
  IF r.stage_order<>n OR r.stage_code IS DISTINCT FROM ctx->'stages'->(n-1)->>'code'
   OR r.decision<>'APPROVE' THEN RETURN -1; END IF;
 END LOOP;
 RETURN n;
END $$;
ALTER FUNCTION finance.approval_progress(uuid,uuid,jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.approval_progress(uuid,uuid,jsonb) FROM PUBLIC;

-- Bounded cursor scans, not a claim that the queue contains all work.
CREATE FUNCTION finance.runtime_approval_queue(t uuid,c uuid,a uuid,after_id uuid,n integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE row_id uuid; ctx jsonb; progress integer; stage jsonb; items jsonb:='[]'; last_id uuid; scanned integer:=0;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR n NOT BETWEEN 1 AND 100 OR after_id IS NULL
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a) AND m.role='FINANCE_APPROVER' AND m.active
 AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'approval queue authority' USING ERRCODE='42501'; END IF;
 FOR row_id IN SELECT ds.id FROM finance.dossier ds JOIN finance.dossier_type_version x ON
  (x.tenant_id,x.company_id,x.id)=(ds.tenant_id,ds.company_id,ds.dossier_type_version_id)
  WHERE (ds.tenant_id,ds.company_id)=(t,c) AND ds.status='REVIEWABLE' AND ds.owner_id<>a
  AND ds.id>after_id AND jsonb_array_length(x.approval_stages)>0 ORDER BY ds.id LIMIT 200
 LOOP
  last_id:=row_id; scanned:=scanned+1;
  ctx:=finance.approval_context(t,c,row_id); IF ctx IS NULL THEN CONTINUE; END IF;
  progress:=finance.approval_progress(t,c,ctx);
  IF progress<0 OR progress>=jsonb_array_length(ctx->'stages') THEN CONTINUE; END IF;
  stage:=ctx->'stages'->progress;
  IF NOT finance.approval_stage_eligible(t,c,a,(ctx->>'owner_id')::uuid,(ctx->>'department_id')::uuid,stage)
  OR EXISTS(SELECT 1 FROM finance.dossier_approval_decision z WHERE (z.tenant_id,z.company_id,z.dossier_id,z.check_id,z.facts_digest,z.actor_id)=
   (t,c,row_id,(ctx->>'check_id')::uuid,decode(ctx->>'digest','hex'),a)) THEN CONTINUE; END IF;
  items:=items||jsonb_build_array((ctx-ARRAY['owner_id','department_id','financial_digest','stages'])||jsonb_build_object('stage_code',stage->>'code','stage_name',stage->>'name','stage_order',progress+1,'stage_count',jsonb_array_length(ctx->'stages')));
  EXIT WHEN jsonb_array_length(items)>=n;
 END LOOP;
 RETURN jsonb_build_object('items',items,'next_after',CASE WHEN scanned=200 OR jsonb_array_length(items)=n THEN last_id ELSE NULL END);
END $$;
ALTER FUNCTION finance.runtime_approval_queue(uuid,uuid,uuid,uuid,integer) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_approval_queue(uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_approval_queue(uuid,uuid,uuid,uuid,integer) TO finance_runtime;

DO $$
DECLARE expr text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'DOSSIER_APPROVAL_DECIDED');
END $$;
CREATE FUNCTION finance.runtime_approval_decide(t uuid,c uuid,a uuid,d uuid,expected_digest text,code text,verdict text,why text,idem text,i uuid,cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; ctx jsonb; stage jsonb; progress integer; digest bytea; previous finance.dossier_approval_decision%ROWTYPE; fresh jsonb;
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
 IF sha256(convert_to(fresh::text,'UTF8')) IS DISTINCT FROM decode(ctx->>'financial_digest','hex')
 OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(fresh) f WHERE f->>'path'='finance.requested' AND f->>'verified'='true'
 AND f->>'currency'=ctx->>'currency' AND (f->>'value')::numeric=(ctx->>'amount')::numeric)
 OR finance.approval_context(t,c,d) IS DISTINCT FROM ctx
 THEN RAISE EXCEPTION 'financial facts changed; repeat preflight' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.dossier_approval_decision(tenant_id,company_id,id,dossier_id,revision_id,type_id,check_id,dossier_version,facts_digest,stage_code,stage_order,actor_id,decision,reason,request_key,request_hash,command_id,correlation_id)
 VALUES(t,c,i,d,(ctx->>'revision_id')::uuid,(ctx->>'type_id')::uuid,(ctx->>'check_id')::uuid,ds.version,decode(expected_digest,'hex'),code,progress+1,a,verdict,why,idem,digest,cmd,corr);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,i,'DOSSIER_APPROVAL_DECIDED');
 RETURN i;
END $$;
ALTER FUNCTION finance.runtime_approval_decide(uuid,uuid,uuid,uuid,text,text,text,text,text,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_approval_decide(uuid,uuid,uuid,uuid,text,text,text,text,text,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_approval_decide(uuid,uuid,uuid,uuid,text,text,text,text,text,uuid,uuid,uuid) TO finance_runtime;

CREATE FUNCTION finance.sealed_approval_receipts(t uuid,c uuid,d uuid,check_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE ctx jsonb; stages jsonb; receipts jsonb;
BEGIN
 SELECT x.approval_stages INTO stages FROM finance.dossier ds JOIN finance.dossier_type_version x
 ON (x.tenant_id,x.company_id,x.id)=(ds.tenant_id,ds.company_id,ds.dossier_type_version_id)
 WHERE (ds.tenant_id,ds.company_id,ds.id)=(t,c,d);
 IF stages IS NULL OR jsonb_array_length(stages)=0 THEN RETURN '[]'::jsonb; END IF;
 ctx:=finance.approval_context(t,c,d);
 IF ctx IS NULL OR (ctx->>'check_id')::uuid IS DISTINCT FROM check_id
 OR finance.approval_progress(t,c,ctx)<>jsonb_array_length(ctx->'stages')
 THEN RAISE EXCEPTION 'supplemental approvals incomplete or stale' USING ERRCODE='23514'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',z.id,'actor',z.actor_id,'stage',z.stage_code,'order',z.stage_order,'facts_digest',ctx->>'digest','decision',z.decision,'reason',z.reason) ORDER BY z.stage_order),'[]'::jsonb)
 INTO receipts FROM finance.dossier_approval_decision z WHERE (z.tenant_id,z.company_id,z.dossier_id,z.check_id,z.facts_digest)=(t,c,d,check_id,decode(ctx->>'digest','hex'));
 RETURN receipts;
END $$;
ALTER FUNCTION finance.sealed_approval_receipts(uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.sealed_approval_receipts(uuid,uuid,uuid,uuid) FROM PUBLIC;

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
  AND x.document_rules='[]'::jsonb
  -- Settlement hold amount is applied advance, not necessarily total expense.
  AND (x.kind<>'SETTLEMENT' OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(x.approval_stages) s WHERE s->'minimum'<>'null'::jsonb))
 )
$$;
ALTER FUNCTION finance.dossier_type_runtime_compatible(uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.dossier_type_runtime_compatible(uuid,uuid,uuid) FROM PUBLIC;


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

 -- Include exact decision receipts in the same canonical snapshot digest.
 IF ds.dossier_type_version_id IS NOT NULL THEN
  render_material:=render_material||jsonb_build_object('dossier_type_version',ds.dossier_type_version_id,
   'approval_receipts',finance.sealed_approval_receipts(t,c,d,check_id));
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

-- The approver may inspect only the exact pending dossier assigned by the
-- configured position, department and live scoped grant. No object URLs.
CREATE FUNCTION finance.runtime_approval_detail(t uuid,c uuid,a uuid,d uuid,expected_digest text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ctx jsonb; progress integer; stage jsonb; checks jsonb; docs jsonb; assertions jsonb;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL OR expected_digest IS NULL
 OR expected_digest!~'^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'approval detail scope' USING ERRCODE='42501'; END IF;
 ctx:=finance.approval_context(t,c,d);
 IF ctx IS NULL OR ctx->>'digest' IS DISTINCT FROM expected_digest THEN RAISE EXCEPTION 'approval facts changed' USING ERRCODE='23514'; END IF;
 progress:=finance.approval_progress(t,c,ctx);
 IF progress<0 OR progress>=jsonb_array_length(ctx->'stages') THEN RAISE EXCEPTION 'approval no longer pending' USING ERRCODE='23514'; END IF;
 stage:=ctx->'stages'->progress;
 IF NOT finance.approval_stage_eligible(t,c,a,(ctx->>'owner_id')::uuid,(ctx->>'department_id')::uuid,stage)
 OR EXISTS(SELECT 1 FROM finance.dossier_approval_decision z WHERE (z.tenant_id,z.company_id,z.dossier_id,z.check_id,z.facts_digest,z.actor_id)=
  (t,c,d,(ctx->>'check_id')::uuid,decode(expected_digest,'hex'),a))
 THEN RAISE EXCEPTION 'approval detail authority' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('key',q.rule_key,'outcome',q.outcome,'severity',q.severity,'detail',q.detail_code) ORDER BY q.rule_key),'[]')
 INTO checks FROM finance.check_result q WHERE (q.tenant_id,q.company_id,q.run_id)=(t,c,(ctx->>'check_id')::uuid);
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',b.id,'kind',u.document_kind,'mime',b.mime,'bytes',b.byte_count) ORDER BY b.id),'[]')
 INTO docs FROM finance.upload_intent u JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(u.tenant_id,u.company_id,u.id)
 WHERE (u.tenant_id,u.company_id,u.dossier_id,u.revision_id)=(t,c,d,(ctx->>'revision_id')::uuid)
 AND u.state='FINALIZED' AND b.scan_state='CLEAN' AND u.generation=b.generation AND u.declared_sha256=b.sha256_digest;
 SELECT q.values_json INTO assertions FROM finance.revision_form_value q
 WHERE (q.tenant_id,q.company_id,q.dossier_id,q.revision_id)=(t,c,d,(ctx->>'revision_id')::uuid)
 AND q.dossier_version<=(ctx->>'version')::bigint ORDER BY q.dossier_version DESC LIMIT 1;
 RETURN jsonb_build_object('digest',expected_digest,'checks',checks,'documents',docs,'declared_values',assertions,'declared_values_verified',false);
END $$;
ALTER FUNCTION finance.runtime_approval_detail(uuid,uuid,uuid,uuid,text) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_approval_detail(uuid,uuid,uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_approval_detail(uuid,uuid,uuid,uuid,text) TO finance_runtime;

CREATE FUNCTION finance.guard_snapshot_approval_receipts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.dossier_type_version_id IS NULL AND NOT EXISTS(SELECT 1 FROM finance.dossier ds
 WHERE (ds.tenant_id,ds.company_id,ds.id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_id) AND ds.dossier_type_version_id IS NOT NULL) THEN RETURN NEW; END IF;
 IF NEW.export_material->'approval_receipts' IS DISTINCT FROM finance.sealed_approval_receipts(NEW.tenant_id,NEW.company_id,NEW.dossier_id,NEW.check_run_id)
 THEN RAISE EXCEPTION 'sealed approval receipt mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION finance.guard_snapshot_approval_receipts() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.guard_snapshot_approval_receipts() FROM PUBLIC;
CREATE TRIGGER snapshot_approval_receipt_guard BEFORE INSERT ON finance.dossier_snapshot
 FOR EACH ROW EXECUTE FUNCTION finance.guard_snapshot_approval_receipts();
