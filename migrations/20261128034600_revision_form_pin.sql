-- E19: immutable revision binding. A published form is pinned at revision
-- creation when available. Legacy/unconfigured revisions may acquire their
-- first pin at authenticated preflight, never silently switch an existing pin.
CREATE TABLE finance.revision_form_pin (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,revision_id uuid NOT NULL,
 dossier_id uuid NOT NULL,policy_id uuid NOT NULL,form_version_id uuid NOT NULL,
 schema_hash bytea NOT NULL CHECK(octet_length(schema_hash)=32),
 bound_on date NOT NULL,
 origin text NOT NULL CHECK(origin IN ('REVISION_CREATED','FIRST_PREFLIGHT','LEGACY_SEAL')),
 bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,revision_id),
 FOREIGN KEY(tenant_id,company_id,revision_id) REFERENCES finance.dossier_revision(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,dossier_id) REFERENCES finance.dossier(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,policy_id) REFERENCES finance.policy_version(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,form_version_id) REFERENCES finance.form_version(tenant_id,company_id,id)
);
ALTER TABLE finance.revision_form_pin ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.revision_form_pin FORCE ROW LEVEL SECURITY;
CREATE TRIGGER revision_form_pin_immutable BEFORE UPDATE OR DELETE ON finance.revision_form_pin
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.revision_form_pin TO finance_workflow_writer;
CREATE POLICY revision_form_pin_writer ON finance.revision_form_pin TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.dossier_revision r WHERE (r.tenant_id,r.company_id,r.id,r.dossier_id)=(revision_form_pin.tenant_id,revision_form_pin.company_id,revision_form_pin.revision_id,revision_form_pin.dossier_id))
 AND EXISTS(SELECT 1 FROM finance.form_version f WHERE (f.tenant_id,f.company_id,f.id,f.policy_id)=(revision_form_pin.tenant_id,revision_form_pin.company_id,revision_form_pin.form_version_id,revision_form_pin.policy_id)
 AND f.state='PUBLISHED' AND revision_form_pin.schema_hash=sha256(convert_to(f.schema_json::text,'UTF8'))));

-- Internal helper follows the existing ready selector (highest version then
-- row UUID); no new cross-policy selection or change to policy publication.
CREATE FUNCTION finance.ensure_revision_form_pin(t uuid,c uuid,d uuid,r uuid,p uuid,day date,origin text)
RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE existing finance.revision_form_pin%ROWTYPE; f finance.form_version%ROWTYPE; k text;
BEGIN
 IF (t,c) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company()) OR d IS NULL OR r IS NULL OR day IS NULL
 THEN RAISE EXCEPTION 'revision pin scope' USING ERRCODE='42501'; END IF;
 SELECT ds.kind INTO STRICT k FROM finance.dossier ds JOIN finance.dossier_revision dr
 ON (dr.tenant_id,dr.company_id,dr.dossier_id)=(ds.tenant_id,ds.company_id,ds.id)
 WHERE (ds.tenant_id,ds.company_id,ds.id,dr.id)=(t,c,d,r);
 PERFORM finance.prototype_policy_lock(t,c,k);
 SELECT x.* INTO existing FROM finance.revision_form_pin x WHERE (x.tenant_id,x.company_id,x.revision_id)=(t,c,r);
 IF FOUND THEN
  IF existing.dossier_id<>d OR existing.policy_id IS DISTINCT FROM p
  OR NOT EXISTS(SELECT 1 FROM finance.form_version fv WHERE (fv.tenant_id,fv.company_id,fv.id,fv.policy_id)=(t,c,existing.form_version_id,p)
      AND fv.state='PUBLISHED' AND sha256(convert_to(fv.schema_json::text,'UTF8'))=existing.schema_hash)
  THEN RAISE EXCEPTION 'revision form or policy changed; create new revision' USING ERRCODE='23514'; END IF;
  RETURN existing.form_version_id;
 END IF;
 IF p IS NULL OR p IS DISTINCT FROM finance.prototype_effective_policy(t,c,k,day) THEN RETURN NULL; END IF;
 SELECT fv.* INTO f FROM finance.form_version fv WHERE (fv.tenant_id,fv.company_id,fv.policy_id)=(t,c,p) AND fv.state='PUBLISHED'
 ORDER BY fv.version DESC,fv.id DESC LIMIT 1;
 IF NOT FOUND THEN RETURN NULL; END IF;
 INSERT INTO finance.revision_form_pin(tenant_id,company_id,revision_id,dossier_id,policy_id,form_version_id,schema_hash,bound_on,origin)
 VALUES(t,c,r,d,p,f.id,sha256(convert_to(f.schema_json::text,'UTF8')),day,origin);
 RETURN f.id;
END $$;
ALTER FUNCTION finance.ensure_revision_form_pin(uuid,uuid,uuid,uuid,uuid,date,text) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.ensure_revision_form_pin(uuid,uuid,uuid,uuid,uuid,date,text) FROM PUBLIC;

CREATE FUNCTION finance.pin_new_dossier_revision() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE k text; p uuid; day date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 -- Unscoped migration/fixture owner is not an application command.
 IF (NEW.tenant_id,NEW.company_id,NEW.owner_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor()) THEN RETURN NEW; END IF;
 SELECT ds.kind INTO STRICT k FROM finance.dossier ds WHERE (ds.tenant_id,ds.company_id,ds.id,ds.owner_id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_id,NEW.owner_id);
 PERFORM finance.prototype_policy_lock(NEW.tenant_id,NEW.company_id,k);
 p:=finance.prototype_effective_policy(NEW.tenant_id,NEW.company_id,k,day);
 PERFORM finance.ensure_revision_form_pin(NEW.tenant_id,NEW.company_id,NEW.dossier_id,NEW.id,p,day,'REVISION_CREATED');
 RETURN NEW;
END $$;
ALTER FUNCTION finance.pin_new_dossier_revision() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.pin_new_dossier_revision() FROM PUBLIC;
CREATE TRIGGER dossier_revision_form_pin AFTER INSERT ON finance.dossier_revision
 FOR EACH ROW EXECUTE FUNCTION finance.pin_new_dossier_revision();

CREATE FUNCTION finance.pin_preflight_form() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (NEW.tenant_id,NEW.company_id,NEW.actor_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 THEN RAISE EXCEPTION 'preflight pin scope' USING ERRCODE='42501'; END IF;
 -- Preflight still reports missing form as before; ready requires a pin.
 PERFORM finance.ensure_revision_form_pin(NEW.tenant_id,NEW.company_id,NEW.dossier_id,NEW.revision_id,NEW.policy_id,NEW.business_day,'FIRST_PREFLIGHT');
 RETURN NEW;
END $$;
ALTER FUNCTION finance.pin_preflight_form() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.pin_preflight_form() FROM PUBLIC;
CREATE TRIGGER preflight_request_form_pin BEFORE INSERT ON finance.preflight_request
 FOR EACH ROW EXECUTE FUNCTION finance.pin_preflight_form();

CREATE FUNCTION finance.guard_snapshot_form_pin() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE pinned uuid; day date:=(clock_timestamp() AT TIME ZONE 'UTC')::date;
BEGIN
 IF (NEW.tenant_id,NEW.company_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company()) THEN RETURN NEW; END IF;
 IF NEW.form_version_id IS NULL OR NEW.policy_id IS NULL THEN RAISE EXCEPTION 'snapshot form pin missing' USING ERRCODE='23514'; END IF;
 pinned:=finance.ensure_revision_form_pin(NEW.tenant_id,NEW.company_id,NEW.dossier_id,NEW.revision_id,NEW.policy_id,day,'LEGACY_SEAL');
 IF pinned IS DISTINCT FROM NEW.form_version_id
 OR NOT EXISTS(SELECT 1 FROM finance.revision_form_pin x WHERE (x.tenant_id,x.company_id,x.revision_id)=(NEW.tenant_id,NEW.company_id,NEW.revision_id)
 AND x.schema_hash=sha256(convert_to((NEW.export_material->'form')::text,'UTF8')))
 THEN RAISE EXCEPTION 'snapshot form differs from revision pin' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION finance.guard_snapshot_form_pin() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.guard_snapshot_form_pin() FROM PUBLIC;
CREATE TRIGGER dossier_snapshot_form_pin BEFORE INSERT ON finance.dossier_snapshot
 FOR EACH ROW EXECUTE FUNCTION finance.guard_snapshot_form_pin();

-- Owner-only immutable projection, including retired policy versions.
CREATE FUNCTION finance.runtime_revision_form(t uuid,c uuid,a uuid,d uuid,r uuid)
RETURNS TABLE(revision_id uuid,policy_id uuid,form_version_id uuid,schema_hash text,schema jsonb,origin text,bound_on text,policy_current boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL OR r IS NULL
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a) AND m.role='REQUESTER' AND m.active
 AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'requester required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT x.revision_id,x.policy_id,x.form_version_id,encode(x.schema_hash,'hex'),f.schema_json,x.origin,x.bound_on::text,
 (p.state='PUBLISHED' AND f.state='PUBLISHED' AND p.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date
 AND p.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date
 AND (SELECT count(*) FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.dossier_kind)=(t,c,ds.kind) AND pv.state='PUBLISHED'
 AND pv.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date AND pv.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date)=1)
 FROM finance.revision_form_pin x JOIN finance.dossier ds ON (ds.tenant_id,ds.company_id,ds.id)=(x.tenant_id,x.company_id,x.dossier_id)
 JOIN finance.form_version f ON (f.tenant_id,f.company_id,f.id,f.policy_id)=(x.tenant_id,x.company_id,x.form_version_id,x.policy_id)
 JOIN finance.policy_version p ON (p.tenant_id,p.company_id,p.id)=(x.tenant_id,x.company_id,x.policy_id)
 WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id,ds.owner_id)=(t,c,d,r,a)
 AND x.schema_hash=sha256(convert_to(f.schema_json::text,'UTF8'));
END $$;
ALTER FUNCTION finance.runtime_revision_form(uuid,uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_revision_form(uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_revision_form(uuid,uuid,uuid,uuid,uuid) TO finance_runtime;
