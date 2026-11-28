-- E19 user-entered form values are assertions, not verified financial facts.
-- Append-only full replacement receipts, optimistic dossier version, exact replay.
CREATE TABLE finance.revision_form_value (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,dossier_id uuid NOT NULL,
 revision_id uuid NOT NULL,actor_id uuid NOT NULL,schema_hash bytea NOT NULL CHECK(octet_length(schema_hash)=32),
 expected_version bigint NOT NULL CHECK(expected_version BETWEEN 0 AND 9007199254740990),
 dossier_version bigint GENERATED ALWAYS AS(expected_version+1) STORED,
 idem text NOT NULL CHECK(idem ~ '^[A-Za-z0-9._~-]{1,128}$'),
 values_json jsonb NOT NULL CHECK(jsonb_typeof(values_json)='object' AND octet_length(values_json::text)<=262144),
 values_hash bytea NOT NULL CHECK(octet_length(values_hash)=32 AND values_hash=sha256(convert_to(values_json::text,'UTF8'))),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,actor_id,idem),
 UNIQUE(tenant_id,company_id,revision_id,expected_version),
 FOREIGN KEY(tenant_id,company_id,revision_id) REFERENCES finance.revision_form_pin(tenant_id,company_id,revision_id),
 FOREIGN KEY(tenant_id,company_id,dossier_id,actor_id) REFERENCES finance.dossier(tenant_id,company_id,id,owner_id)
);
ALTER TABLE finance.revision_form_value ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.revision_form_value FORCE ROW LEVEL SECURITY;
CREATE TRIGGER revision_form_value_immutable BEFORE UPDATE OR DELETE ON finance.revision_form_value
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.revision_form_value TO finance_workflow_writer;
CREATE POLICY revision_value_writer ON finance.revision_form_value TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.revision_form_pin p WHERE (p.tenant_id,p.company_id,p.revision_id,p.dossier_id,p.schema_hash)=
 (revision_form_value.tenant_id,revision_form_value.company_id,revision_form_value.revision_id,revision_form_value.dossier_id,revision_form_value.schema_hash)));
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'FORM_VALUES_SAVED');
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.outbox'::regclass AND conname='outbox_event_type_check';
 EXECUTE 'ALTER TABLE finance.outbox DROP CONSTRAINT outbox_event_type_check';
 EXECUTE format('ALTER TABLE finance.outbox ADD CONSTRAINT outbox_event_type_check CHECK ((%s) OR event_type=%L)',expr,'FORM_VALUES_SAVED');
END $$;

CREATE FUNCTION finance.form_decimal_valid(s text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT COALESCE(s ~ '^-?[0-9]+(\.[0-9]{1,8})?$' AND length(s)<=128
 AND length(ltrim(split_part(ltrim(s,'-'),'.',1),'0'))<=20,false)
$$;
REVOKE ALL ON FUNCTION finance.form_decimal_valid(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.form_decimal_valid(text) TO finance_workflow_writer;

-- DB-side checks also apply to callers of the SQL command outside the API.
-- Conditions reference earlier validated controls; hidden values are rejected.
CREATE FUNCTION finance.form_values_valid(def jsonb,vals jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE field jsonb; k text; ty text; x jsonb; s text; visible text[]:=ARRAY[]::text[]; known text[]:=ARRAY[]::text[]; cond jsonb; show boolean;
BEGIN
 IF jsonb_typeof(def->'fields') IS DISTINCT FROM 'array' OR jsonb_typeof(vals) IS DISTINCT FROM 'object'
 OR jsonb_array_length(def->'fields') NOT BETWEEN 1 AND 256 OR octet_length(vals::text)>262144 THEN RETURN false; END IF;
 FOR field IN SELECT value FROM jsonb_array_elements(def->'fields') LOOP
  k:=field->>'key'; ty:=field->>'type'; cond:=field->'visible_if';
  IF k IS NULL OR k=ANY(known) THEN RETURN false; END IF;
  known:=array_append(known,k);
  show:=cond IS NULL OR cond='null'::jsonb OR COALESCE((cond->>'field')=ANY(visible) AND vals->(cond->>'field')=cond->'equals',false);
  IF NOT show THEN IF vals?k THEN RETURN false; END IF; CONTINUE; END IF;
  IF NOT vals?k THEN
   IF COALESCE((field->>'required')::boolean,false) OR COALESCE((field->>'required_when_visible')::boolean,false) THEN RETURN false; END IF;
   CONTINUE;
  END IF;
  x:=vals->k; s:=x#>>'{}';
  CASE ty
   WHEN 'text' THEN IF jsonb_typeof(x)<>'string' OR btrim(s)='' OR octet_length(s)>4096 OR s ~ '[[:cntrl:]]' THEN RETURN false; END IF;
   WHEN 'boolean' THEN IF jsonb_typeof(x)<>'boolean' THEN RETURN false; END IF;
   WHEN 'enum' THEN IF jsonb_typeof(x)<>'string' OR NOT COALESCE((field->'options')?s,false) THEN RETURN false; END IF;
   WHEN 'decimal' THEN IF jsonb_typeof(x)<>'string' OR NOT finance.form_decimal_valid(s) THEN RETURN false; END IF;
   WHEN 'money' THEN
    IF jsonb_typeof(x)<>'object' OR NOT(x?&ARRAY['amount','currency'])
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(x) keys(name) WHERE keys.name NOT IN ('amount','currency'))
    OR jsonb_typeof(x->'amount') IS DISTINCT FROM 'string' OR NOT finance.form_decimal_valid(x->>'amount')
    OR jsonb_typeof(x->'currency') IS DISTINCT FROM 'string' OR (x->>'currency') !~ '^[A-Z]{3}$' THEN RETURN false; END IF;
   WHEN 'date' THEN
    IF jsonb_typeof(x)<>'string' OR s !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR left(s,4)='0000' THEN RETURN false; END IF;
    BEGIN IF to_char(s::date,'YYYY-MM-DD')<>s THEN RETURN false; END IF;
    EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN false; END;
   ELSE RETURN false;
  END CASE;
  visible:=array_append(visible,k);
 END LOOP;
 RETURN NOT EXISTS(SELECT 1 FROM jsonb_object_keys(vals) keys(name) WHERE NOT keys.name=ANY(known));
END $$;
REVOKE ALL ON FUNCTION finance.form_values_valid(jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.form_values_valid(jsonb,jsonb) TO finance_workflow_writer;

CREATE FUNCTION finance.runtime_save_revision_form(t uuid,c uuid,a uuid,d uuid,r uuid,v bigint,h bytea,vals jsonb,idem_key text,cmd uuid,corr uuid)
RETURNS TABLE(id uuid,revision_id uuid,dossier_version bigint,schema_hash text,values_hash text,values_json jsonb)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE ds finance.dossier%ROWTYPE; prior finance.revision_form_value%ROWTYPE; pin record;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL OR r IS NULL OR v IS NULL OR v NOT BETWEEN 0 AND 9007199254740990
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR h IS NULL OR octet_length(h)<>32 OR jsonb_typeof(vals) IS DISTINCT FROM 'object' OR octet_length(vals::text)>262144
 OR idem_key IS NULL OR idem_key !~ '^[A-Za-z0-9._~-]{1,128}$' OR cmd IS NULL OR corr IS NULL
 THEN RAISE EXCEPTION 'invalid form values' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a) AND m.role='REQUESTER'
 AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'requester required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.form.values/v1/'||t::text||'/'||c::text||'/'||a::text||'/'||idem_key,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier/v1/'||t::text||'/'||c::text||'/'||d::text,0));
 SELECT x.* INTO ds FROM finance.dossier x WHERE (x.tenant_id,x.company_id,x.id,x.owner_id)=(t,c,d,a) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'dossier authority' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO prior FROM finance.revision_form_value x WHERE (x.tenant_id,x.company_id,x.actor_id,x.idem)=(t,c,a,idem_key);
 IF FOUND THEN
  IF (prior.dossier_id,prior.revision_id,prior.expected_version,prior.schema_hash,prior.values_json) IS DISTINCT FROM (d,r,v,h,vals)
  THEN RAISE EXCEPTION 'form value replay conflict' USING ERRCODE='23514'; END IF;
  RETURN QUERY SELECT prior.id,prior.revision_id,prior.dossier_version,encode(prior.schema_hash,'hex'),encode(prior.values_hash,'hex'),prior.values_json;
  RETURN;
 END IF;
 IF ds.version<>v OR ds.status<>'DRAFT' OR NOT EXISTS(SELECT 1 FROM finance.dossier_revision dr WHERE (dr.tenant_id,dr.company_id,dr.dossier_id,dr.id,dr.number)=(t,c,d,r,ds.revision))
 THEN RAISE EXCEPTION 'stale draft' USING ERRCODE='23514'; END IF;
 PERFORM finance.prototype_policy_lock(t,c,ds.kind);
 SELECT * INTO pin FROM finance.runtime_revision_form(t,c,a,d,r);
 IF NOT FOUND OR NOT pin.policy_current OR pin.schema_hash<>encode(h,'hex') OR NOT finance.form_values_valid(pin.schema,vals)
 THEN RAISE EXCEPTION 'invalid or stale form values' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.revision_form_value(tenant_id,company_id,id,dossier_id,revision_id,actor_id,schema_hash,expected_version,idem,values_json,values_hash)
 VALUES(t,c,cmd,d,r,a,h,v,idem_key,vals,sha256(convert_to(vals::text,'UTF8'))) RETURNING * INTO prior;
 UPDATE finance.dossier x SET version=v+1,updated_at=GREATEST(x.updated_at,clock_timestamp()) WHERE (x.tenant_id,x.company_id,x.id)=(t,c,d);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,d,'FORM_VALUES_SAVED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES(t,c,cmd,cmd,d,'FORM_VALUES_SAVED');
 RETURN QUERY SELECT prior.id,prior.revision_id,prior.dossier_version,encode(prior.schema_hash,'hex'),encode(prior.values_hash,'hex'),prior.values_json;
END $$;
ALTER FUNCTION finance.runtime_save_revision_form(uuid,uuid,uuid,uuid,uuid,bigint,bytea,jsonb,text,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_save_revision_form(uuid,uuid,uuid,uuid,uuid,bigint,bytea,jsonb,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_save_revision_form(uuid,uuid,uuid,uuid,uuid,bigint,bytea,jsonb,text,uuid,uuid) TO finance_runtime;

CREATE FUNCTION finance.runtime_revision_values(t uuid,c uuid,a uuid,d uuid,r uuid)
RETURNS TABLE(id uuid,revision_id uuid,dossier_version bigint,schema_hash text,values_hash text,values_json jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT x.id,x.revision_id,x.dossier_version,encode(x.schema_hash,'hex'),encode(x.values_hash,'hex'),x.values_json
 FROM finance.runtime_revision_form(t,c,a,d,r) pin
 JOIN finance.revision_form_value x ON (x.tenant_id,x.company_id,x.dossier_id,x.revision_id,x.actor_id)=(t,c,d,pin.revision_id,a)
 WHERE encode(x.schema_hash,'hex')=pin.schema_hash ORDER BY x.dossier_version DESC LIMIT 1
$$;
ALTER FUNCTION finance.runtime_revision_values(uuid,uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_revision_values(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_revision_values(uuid,uuid,uuid,uuid,uuid) TO finance_runtime;
