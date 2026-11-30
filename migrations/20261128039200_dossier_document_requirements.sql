-- Additional, immutable document rules; not a replacement for core policy gates.
ALTER TABLE finance.dossier_type_version ADD COLUMN document_rules jsonb NOT NULL DEFAULT '[]'::jsonb
 CHECK(jsonb_typeof(document_rules)='array' AND jsonb_array_length(document_rules)<=64 AND octet_length(document_rules::text)<=65536);
CREATE FUNCTION finance.dossier_document_rules_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE r jsonb; c jsonb; v jsonb; field jsonb; schema jsonb; codes text[]:=ARRAY[]::text[]; cats text[];
BEGIN
 IF NEW.form_version_id IS NOT NULL THEN
  SELECT f.schema_json INTO schema FROM finance.form_version f WHERE
   (f.tenant_id,f.company_id,f.id,f.policy_id,f.author_id)=(NEW.tenant_id,NEW.company_id,NEW.form_version_id,NEW.policy_id,NEW.author_id) AND f.state='DRAFT';
 END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(NEW.document_rules) LOOP
  IF jsonb_typeof(r) IS DISTINCT FROM 'object' OR NOT(r?&ARRAY['code','label','categories','mode','minimum','required','condition'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(r) k WHERE k NOT IN ('code','label','categories','mode','minimum','required','condition'))
   OR jsonb_typeof(r->'code') IS DISTINCT FROM 'string' OR (r->>'code') !~ '^[A-Z][A-Z0-9_]{0,63}$'
   OR (r->>'code')=ANY(codes) OR jsonb_typeof(r->'label') IS DISTINCT FROM 'string'
   OR btrim(r->>'label')='' OR octet_length(r->>'label')>200 OR (r->>'label')~'[[:cntrl:]]'
   OR jsonb_typeof(r->'categories') IS DISTINCT FROM 'array' OR jsonb_typeof(r->'mode') IS DISTINCT FROM 'string'
   OR r->>'mode' NOT IN ('any','all') OR jsonb_typeof(r->'minimum') IS DISTINCT FROM 'number'
   OR (r->>'minimum') !~ '^([1-9]|[1-5][0-9]|6[0-4])$' OR jsonb_typeof(r->'required') IS DISTINCT FROM 'boolean'
  THEN RAISE EXCEPTION 'invalid document rule' USING ERRCODE='23514'; END IF;
  codes:=array_append(codes,r->>'code'); cats:=ARRAY[]::text[];
  IF jsonb_array_length(r->'categories') NOT BETWEEN 1 AND 16 THEN RAISE EXCEPTION 'invalid alternatives' USING ERRCODE='23514'; END IF;
  FOR v IN SELECT value FROM jsonb_array_elements(r->'categories') LOOP
   IF jsonb_typeof(v) IS DISTINCT FROM 'string' OR (v#>>'{}') !~ '^[A-Z][A-Z0-9_]{0,63}$' OR (v#>>'{}')=ANY(cats)
    THEN RAISE EXCEPTION 'invalid document category' USING ERRCODE='23514'; END IF;
   cats:=array_append(cats,v#>>'{}');
  END LOOP;
  c:=r->'condition';
  IF c<>'null'::jsonb THEN
   IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR NOT(c?&ARRAY['field','equals'])
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(c) k WHERE k NOT IN ('field','equals'))
    OR jsonb_typeof(c->'field') IS DISTINCT FROM 'string' OR (c->>'field') !~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'
   THEN RAISE EXCEPTION 'invalid condition' USING ERRCODE='23514'; END IF;
   SELECT f INTO field FROM jsonb_array_elements(schema->'fields') f WHERE f->>'key'=c->>'field';
   IF field IS NULL OR NOT COALESCE(
     (field->>'type'='boolean' AND jsonb_typeof(c->'equals')='boolean')
     OR (field->>'type' IN ('text','enum') AND jsonb_typeof(c->'equals')='string'
         AND btrim(c->>'equals')<>'' AND octet_length(c->>'equals')<=128 AND (c->>'equals')!~'[[:cntrl:]]'
         AND (field->>'type'='text' OR (field->'options')?(c->>'equals'))),false)
    THEN RAISE EXCEPTION 'condition must match pinned form field' USING ERRCODE='23514'; END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER dossier_document_rules_guard BEFORE INSERT ON finance.dossier_type_version
 FOR EACH ROW EXECUTE FUNCTION finance.dossier_document_rules_guard();
