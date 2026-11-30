-- Administrative component bindings, not runtime policy selection.
ALTER TABLE finance.dossier_type_version
 ADD COLUMN form_version_id uuid,
 ADD COLUMN workflow_version_id uuid,
 ADD COLUMN template_version_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
 ADD FOREIGN KEY(tenant_id,company_id,form_version_id) REFERENCES finance.form_version(tenant_id,company_id,id),
 ADD FOREIGN KEY(tenant_id,company_id,workflow_version_id) REFERENCES finance.workflow_version(tenant_id,company_id,id),
 ADD CHECK(cardinality(template_version_ids)<=32 AND array_position(template_version_ids,NULL) IS NULL);

CREATE FUNCTION finance.dossier_type_components_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE item uuid;
BEGIN
 IF (NEW.tenant_id,NEW.company_id,NEW.author_id) IS DISTINCT FROM
 (finance.scope_tenant(),finance.scope_company(),finance.scope_actor()) THEN
  RAISE EXCEPTION 'catalog scope mismatch' USING ERRCODE='42501';
 END IF;
 IF NEW.form_version_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM finance.form_version f WHERE
  (f.tenant_id,f.company_id,f.id,f.policy_id,f.author_id)=(NEW.tenant_id,NEW.company_id,NEW.form_version_id,NEW.policy_id,NEW.author_id)
  AND f.state='DRAFT') THEN RAISE EXCEPTION 'invalid form pin' USING ERRCODE='23514'; END IF;
 IF NEW.workflow_version_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM finance.workflow_version w WHERE
  (w.tenant_id,w.company_id,w.id,w.policy_id,w.author_id)=(NEW.tenant_id,NEW.company_id,NEW.workflow_version_id,NEW.policy_id,NEW.author_id)
  AND w.state='DRAFT') THEN RAISE EXCEPTION 'invalid workflow pin' USING ERRCODE='23514'; END IF;
 IF cardinality(NEW.template_version_ids)<>(SELECT count(DISTINCT x) FROM unnest(NEW.template_version_ids) x)
 THEN RAISE EXCEPTION 'duplicate template pin' USING ERRCODE='23514'; END IF;
 FOREACH item IN ARRAY NEW.template_version_ids LOOP
  IF NOT EXISTS(SELECT 1 FROM finance.template_version v WHERE
   (v.tenant_id,v.company_id,v.id,v.policy_id,v.author_id)=(NEW.tenant_id,NEW.company_id,item,NEW.policy_id,NEW.author_id)
   AND v.state='DRAFT') THEN RAISE EXCEPTION 'invalid template pin' USING ERRCODE='23514'; END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER dossier_type_components_guard BEFORE INSERT ON finance.dossier_type_version
 FOR EACH ROW EXECUTE FUNCTION finance.dossier_type_components_guard();
