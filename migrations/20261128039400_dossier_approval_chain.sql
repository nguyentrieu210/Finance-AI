-- Supplemental approval configuration, not a grant or a decision.
ALTER TABLE finance.dossier_type_version ADD COLUMN approval_stages jsonb NOT NULL DEFAULT '[]'::jsonb
 CHECK(jsonb_typeof(approval_stages)='array' AND jsonb_array_length(approval_stages)<=16 AND octet_length(approval_stages::text)<=32768);

-- Return only active position and department metadata, never staff identities.
CREATE FUNCTION finance.approval_directory(t uuid,c uuid,a uuid)
RETURNS TABLE(id uuid,name text,kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT q.id,q.name,q.kind FROM (
  SELECT p.id,p.name,'POSITION'::text AS kind FROM finance.staff_position p WHERE p.tenant_id=t AND p.company_id=c AND p.active
  UNION ALL
  SELECT u.id,u.name,'DEPARTMENT'::text FROM finance.organization_unit u WHERE u.tenant_id=t AND u.company_id=c AND u.active AND u.kind='DEPARTMENT'
 ) q
 WHERE t=finance.scope_tenant() AND c=finance.scope_company() AND a=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE m.tenant_id=t AND m.company_id=c AND m.actor_id=a
 AND m.role='POLICY_ADMIN' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 ORDER BY q.kind,q.name,q.id LIMIT 1001
$$;
ALTER FUNCTION finance.approval_directory(uuid,uuid,uuid) OWNER TO finance_membership_writer;
REVOKE ALL ON FUNCTION finance.approval_directory(uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.approval_directory(uuid,uuid,uuid) TO finance_runtime;

CREATE FUNCTION finance.dossier_approval_stages_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE s jsonb; money jsonb; code text; seen text[]:=ARRAY[]::text[]; refs jsonb;
BEGIN
 IF jsonb_array_length(NEW.approval_stages)=0 THEN RETURN NEW; END IF;
 IF NEW.workflow_version_id IS NULL THEN RAISE EXCEPTION 'workflow pin required' USING ERRCODE='23514'; END IF;
 SELECT jsonb_agg(to_jsonb(q)) INTO refs FROM finance.approval_directory(NEW.tenant_id,NEW.company_id,NEW.author_id) q;
 IF refs IS NULL OR jsonb_array_length(refs)>1000 THEN RAISE EXCEPTION 'approval directory unavailable' USING ERRCODE='23514'; END IF;
 FOR s IN SELECT value FROM jsonb_array_elements(NEW.approval_stages) LOOP
  IF jsonb_typeof(s) IS DISTINCT FROM 'object'
   OR NOT(s?&ARRAY['code','name','position_id','department_mode','department_id','minimum'])
   OR EXISTS(SELECT 1 FROM jsonb_object_keys(s) k WHERE k NOT IN ('code','name','position_id','department_mode','department_id','minimum'))
   OR jsonb_typeof(s->'code') IS DISTINCT FROM 'string' OR (s->>'code') !~ '^[A-Z][A-Z0-9_]{0,63}$'
   OR jsonb_typeof(s->'name') IS DISTINCT FROM 'string' OR btrim(s->>'name')='' OR octet_length(s->>'name')>200 OR (s->>'name')~'[[:cntrl:]]'
   OR jsonb_typeof(s->'position_id') IS DISTINCT FROM 'string'
   OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(refs) x WHERE x->>'kind'='POSITION' AND x->>'id'=s->>'position_id')
   OR jsonb_typeof(s->'department_mode') IS DISTINCT FROM 'string'
   OR s->>'department_mode' NOT IN ('dossier','fixed','company')
  THEN RAISE EXCEPTION 'invalid approval stage' USING ERRCODE='23514'; END IF;
  code:=s->>'code';
  IF code=ANY(seen) THEN RAISE EXCEPTION 'duplicate approval stage' USING ERRCODE='23514'; END IF;
  seen:=array_append(seen,code);
  IF s->>'department_mode'='fixed' THEN
   IF jsonb_typeof(s->'department_id') IS DISTINCT FROM 'string'
    OR NOT EXISTS(SELECT 1 FROM jsonb_array_elements(refs) x WHERE x->>'kind'='DEPARTMENT' AND x->>'id'=s->>'department_id')
    THEN RAISE EXCEPTION 'invalid approval department' USING ERRCODE='23514'; END IF;
  ELSIF s->'department_id'<>'null'::jsonb THEN RAISE EXCEPTION 'unexpected department' USING ERRCODE='23514'; END IF;
  money:=s->'minimum';
  IF money<>'null'::jsonb THEN
   IF jsonb_typeof(money) IS DISTINCT FROM 'object' OR NOT(money?&ARRAY['amount','currency'])
    OR EXISTS(SELECT 1 FROM jsonb_object_keys(money) k WHERE k NOT IN ('amount','currency'))
    OR jsonb_typeof(money->'amount') IS DISTINCT FROM 'string'
    OR (money->>'amount') !~ '^[0-9]{1,20}(\.[0-9]{1,8})?$'
    OR jsonb_typeof(money->'currency') IS DISTINCT FROM 'string' OR (money->>'currency') !~ '^[A-Z]{3}$'
   THEN RAISE EXCEPTION 'invalid approval threshold' USING ERRCODE='23514'; END IF;
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
CREATE TRIGGER dossier_approval_stages_guard BEFORE INSERT ON finance.dossier_type_version
 FOR EACH ROW EXECUTE FUNCTION finance.dossier_approval_stages_guard();
