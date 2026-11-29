-- Independently approved type versions. Initial runtime supports only configurations
-- whose existing policy, form, workflow and output set are enforced end-to-end.
CREATE TABLE finance.dossier_type_activation (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,type_id uuid NOT NULL,
 checker_id uuid NOT NULL,command_id uuid NOT NULL,correlation_id uuid NOT NULL,
 activated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,type_id),
 UNIQUE(tenant_id,company_id,command_id),
 FOREIGN KEY(tenant_id,company_id,type_id) REFERENCES finance.dossier_type_version(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,checker_id) REFERENCES finance.identity_subject(tenant_id,id)
);
ALTER TABLE finance.dossier_type_activation ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.dossier_type_activation FORCE ROW LEVEL SECURITY;
CREATE POLICY dossier_type_activation_writer ON finance.dossier_type_activation TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND checker_id=finance.scope_actor());
GRANT SELECT,INSERT ON finance.dossier_type_activation TO finance_workflow_writer;
CREATE TRIGGER dossier_type_activation_immutable BEFORE UPDATE OR DELETE ON finance.dossier_type_activation
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT ON finance.dossier_type_version,finance.workflow_version TO finance_workflow_writer;
CREATE POLICY dossier_type_writer_read ON finance.dossier_type_version FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY workflow_type_writer_read ON finance.workflow_version FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());

CREATE FUNCTION finance.dossier_type_runtime_compatible(t uuid,c uuid,i uuid) RETURNS boolean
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
  AND x.document_rules='[]'::jsonb AND x.approval_stages='[]'::jsonb
 )
$$;
ALTER FUNCTION finance.dossier_type_runtime_compatible(uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.dossier_type_runtime_compatible(uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION finance.runtime_dossier_type_catalog(t uuid,c uuid,a uuid,for_checker boolean)
RETURNS TABLE(id uuid,code text,name text,kind text,version bigint,active boolean,compatible boolean,configuration jsonb)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT x.id,x.code,x.name,x.kind,x.version,act.type_id IS NOT NULL,finance.dossier_type_runtime_compatible(t,c,x.id),
 CASE WHEN for_checker THEN jsonb_build_object('description',x.description,'policy_id',x.policy_id,
 'form_version_id',x.form_version_id,'workflow_version_id',x.workflow_version_id,
 'template_version_ids',x.template_version_ids,'document_rules',x.document_rules,'approval_stages',x.approval_stages) ELSE NULL END
 FROM finance.dossier_type_version x
 JOIN finance.policy_version p ON (p.tenant_id,p.company_id,p.id)=(x.tenant_id,x.company_id,x.policy_id)
 LEFT JOIN finance.dossier_type_activation act ON (act.tenant_id,act.company_id,act.type_id)=(x.tenant_id,x.company_id,x.id)
 WHERE (t,c,a)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND (x.tenant_id,x.company_id)=(t,c)
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role=CASE WHEN for_checker THEN 'FINANCE_APPROVER' ELSE 'REQUESTER' END AND m.active
 AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 AND NOT EXISTS(SELECT 1 FROM finance.dossier_type_version newer WHERE (newer.tenant_id,newer.company_id,newer.code)=(t,c,x.code) AND newer.version>x.version)
 AND NOT x.archived AND ((for_checker AND p.checker_id=a AND x.author_id<>a)
 OR (NOT for_checker AND act.type_id IS NOT NULL AND finance.dossier_type_runtime_compatible(t,c,x.id)))
 ORDER BY x.code LIMIT 1001
$$;
ALTER FUNCTION finance.runtime_dossier_type_catalog(uuid,uuid,uuid,boolean) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_dossier_type_catalog(uuid,uuid,uuid,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_dossier_type_catalog(uuid,uuid,uuid,boolean) TO finance_runtime;

CREATE FUNCTION finance.runtime_activate_dossier_type(t uuid,c uuid,a uuid,i uuid,cmd uuid,corr uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x finance.dossier_type_version%ROWTYPE;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=clock_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'independent checker required' USING ERRCODE='42501'; END IF;
 SELECT * INTO x FROM finance.dossier_type_version WHERE (tenant_id,company_id,id)=(t,c,i);
 IF NOT FOUND OR x.author_id=a OR NOT EXISTS(SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id,p.checker_id)=(t,c,x.policy_id,a))
 THEN RAISE EXCEPTION 'policy checker required' USING ERRCODE='42501'; END IF;
 PERFORM finance.prototype_policy_lock(t,c,x.kind);
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier-type.code/'||t||'/'||c||'/'||x.code,0));
 IF NOT finance.dossier_type_runtime_compatible(t,c,i)
 OR EXISTS(SELECT 1 FROM finance.dossier_type_version newer WHERE (newer.tenant_id,newer.company_id,newer.code)=(t,c,x.code) AND newer.version>x.version)
 THEN RAISE EXCEPTION 'type version not runtime compatible' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.dossier_type_activation(tenant_id,company_id,type_id,checker_id,command_id,correlation_id)
 VALUES(t,c,i,a,cmd,corr) ON CONFLICT(tenant_id,company_id,type_id) DO NOTHING;
 RETURN i;
END $$;
ALTER FUNCTION finance.runtime_activate_dossier_type(uuid,uuid,uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_activate_dossier_type(uuid,uuid,uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_activate_dossier_type(uuid,uuid,uuid,uuid,uuid,uuid) TO finance_runtime;

ALTER TABLE finance.dossier ADD COLUMN dossier_type_version_id uuid,
 ADD FOREIGN KEY(tenant_id,company_id,dossier_type_version_id) REFERENCES finance.dossier_type_version(tenant_id,company_id,id);
ALTER TABLE finance.dossier_snapshot ADD COLUMN dossier_type_version_id uuid,
 ADD FOREIGN KEY(tenant_id,company_id,dossier_type_version_id) REFERENCES finance.dossier_type_version(tenant_id,company_id,id);

CREATE FUNCTION finance.dossier_type_insert_guard() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE x finance.dossier_type_version%ROWTYPE;
BEGIN
 IF NEW.dossier_type_version_id IS NULL THEN RETURN NEW; END IF;
 IF (NEW.tenant_id,NEW.company_id,NEW.owner_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 THEN RAISE EXCEPTION 'invalid type scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO x FROM finance.dossier_type_version WHERE (tenant_id,company_id,id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_type_version_id);
 IF NOT FOUND OR x.kind<>NEW.kind THEN RAISE EXCEPTION 'type kind mismatch' USING ERRCODE='23514'; END IF;
 PERFORM finance.prototype_policy_lock(NEW.tenant_id,NEW.company_id,NEW.kind);
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier-type.code/'||NEW.tenant_id||'/'||NEW.company_id||'/'||x.code,0));
 IF NOT finance.dossier_type_runtime_compatible(NEW.tenant_id,NEW.company_id,x.id)
 OR NOT EXISTS(SELECT 1 FROM finance.dossier_type_activation act WHERE (act.tenant_id,act.company_id,act.type_id)=(NEW.tenant_id,NEW.company_id,x.id))
 OR EXISTS(SELECT 1 FROM finance.dossier_type_version newer WHERE (newer.tenant_id,newer.company_id,newer.code)=(NEW.tenant_id,NEW.company_id,x.code) AND newer.version>x.version)
 THEN RAISE EXCEPTION 'type not active for new dossiers' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
ALTER FUNCTION finance.dossier_type_insert_guard() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.dossier_type_insert_guard() FROM PUBLIC;
CREATE TRIGGER dossier_type_insert_guard BEFORE INSERT ON finance.dossier FOR EACH ROW EXECUTE FUNCTION finance.dossier_type_insert_guard();

CREATE FUNCTION finance.dossier_type_pin_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.dossier_type_version_id IS DISTINCT FROM OLD.dossier_type_version_id THEN
 RAISE EXCEPTION 'immutable dossier type pin' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dossier_type_pin_immutable BEFORE UPDATE ON finance.dossier FOR EACH ROW EXECUTE FUNCTION finance.dossier_type_pin_immutable();

-- Check at preflight and at READY. A policy change, unimplemented supplemental
-- rule or changed component must never be silently substituted.
CREATE FUNCTION finance.dossier_type_gate(t uuid,c uuid,d uuid,p uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE i uuid; x finance.dossier_type_version%ROWTYPE;
BEGIN
 SELECT ds.dossier_type_version_id INTO STRICT i FROM finance.dossier ds WHERE (ds.tenant_id,ds.company_id,ds.id)=(t,c,d);
 IF i IS NULL THEN RETURN NULL; END IF;
 SELECT * INTO STRICT x FROM finance.dossier_type_version WHERE (tenant_id,company_id,id)=(t,c,i);
 IF x.policy_id IS DISTINCT FROM p OR NOT finance.dossier_type_runtime_compatible(t,c,i)
 OR NOT EXISTS(SELECT 1 FROM finance.dossier_type_activation act WHERE (act.tenant_id,act.company_id,act.type_id)=(t,c,i))
 THEN RAISE EXCEPTION 'pinned dossier type no longer compatible' USING ERRCODE='23514'; END IF;
 RETURN i;
END $$;
ALTER FUNCTION finance.dossier_type_gate(uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.dossier_type_gate(uuid,uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION finance.dossier_type_preflight_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM finance.dossier_type_gate(NEW.tenant_id,NEW.company_id,NEW.dossier_id,NEW.policy_id);
 RETURN NEW;
END $$;
ALTER FUNCTION finance.dossier_type_preflight_guard() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.dossier_type_preflight_guard() FROM PUBLIC;
CREATE TRIGGER dossier_type_preflight_guard BEFORE INSERT ON finance.preflight_request FOR EACH ROW EXECUTE FUNCTION finance.dossier_type_preflight_guard();

CREATE FUNCTION finance.dossier_type_snapshot_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE i uuid; x finance.dossier_type_version%ROWTYPE; ids uuid[];
BEGIN
 IF (NEW.tenant_id,NEW.company_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company()) THEN
  IF NEW.dossier_type_version_id IS NOT NULL THEN RAISE EXCEPTION 'typed snapshot scope required' USING ERRCODE='42501'; END IF;
  RETURN NEW;
 END IF;
 i:=finance.dossier_type_gate(NEW.tenant_id,NEW.company_id,NEW.dossier_id,NEW.policy_id);
 IF i IS NULL THEN
  IF NEW.dossier_type_version_id IS NOT NULL THEN RAISE EXCEPTION 'unexpected snapshot type' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO STRICT x FROM finance.dossier_type_version WHERE (tenant_id,company_id,id)=(NEW.tenant_id,NEW.company_id,i);
 SELECT array_agg((p->>'id')::uuid ORDER BY n) INTO ids FROM jsonb_array_elements(NEW.export_material->'template_plan') WITH ORDINALITY z(p,n);
 IF NEW.form_version_id IS DISTINCT FROM x.form_version_id OR ids IS DISTINCT FROM x.template_version_ids
 THEN RAISE EXCEPTION 'snapshot differs from pinned dossier type' USING ERRCODE='23514'; END IF;
 NEW.dossier_type_version_id:=i;
 RETURN NEW;
END $$;
ALTER FUNCTION finance.dossier_type_snapshot_guard() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.dossier_type_snapshot_guard() FROM PUBLIC;
CREATE TRIGGER dossier_type_snapshot_guard BEFORE INSERT ON finance.dossier_snapshot FOR EACH ROW EXECUTE FUNCTION finance.dossier_type_snapshot_guard();
