-- Recalculate declared row values under the immutable table schema.
-- Derived values remain separate from financial facts and are not accepted as inputs.
CREATE FUNCTION finance.form_table_calculations_valid(spec jsonb, rows jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE calculations jsonb:=COALESCE(spec->'calculations','[]'::jsonb);
 totals jsonb:=COALESCE(spec->'totals','[]'::jsonb);
 cols text[]; available text[]; names text[]:=ARRAY[]::text[];
 calc jsonb; expr jsonb; item jsonb; r jsonb; v jsonb; sums jsonb:='{}'::jsonb;
 k text; l text; rr text; op text; a numeric; b numeric; result numeric;
BEGIN
 IF jsonb_typeof(calculations) IS DISTINCT FROM 'array' OR jsonb_typeof(totals) IS DISTINCT FROM 'array'
  OR jsonb_typeof(rows) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(calculations)>64 OR jsonb_array_length(totals)>64 THEN RETURN false; END IF;
 SELECT COALESCE(array_agg(f->>'key'),ARRAY[]::text[]),
  COALESCE(array_agg(f->>'key') FILTER(WHERE f->>'type'='decimal'),ARRAY[]::text[])
 INTO cols,available FROM jsonb_array_elements(spec->'row_schema'->'fields') f;
 FOR calc IN SELECT value FROM jsonb_array_elements(calculations) LOOP
  IF jsonb_typeof(calc) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF NOT(calc?&ARRAY['target','expression']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(calc) x WHERE x NOT IN ('target','expression')) THEN RETURN false; END IF;
  k:=calc->>'target'; expr:=calc->'expression';
  IF jsonb_typeof(calc->'target') IS DISTINCT FROM 'string' OR k !~ '^[A-Za-z][A-Za-z0-9_]{0,63}$'
   OR k=ANY(cols) OR k=ANY(available) OR jsonb_typeof(expr) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
  IF NOT(expr?&ARRAY['op','left','right']) OR EXISTS(SELECT 1 FROM jsonb_object_keys(expr) x WHERE x NOT IN ('op','left','right')) THEN RETURN false; END IF;
  op:=expr->>'op'; l:=expr->>'left'; rr:=expr->>'right';
  IF jsonb_typeof(expr->'op') IS DISTINCT FROM 'string' OR jsonb_typeof(expr->'left') IS DISTINCT FROM 'string'
   OR jsonb_typeof(expr->'right') IS DISTINCT FROM 'string' OR op NOT IN ('add','subtract','multiply')
   OR NOT(l=ANY(available)) OR NOT(rr=ANY(available)) THEN RETURN false; END IF;
  available:=array_append(available,k);
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(totals) LOOP
  k:=item#>>'{}';
  IF jsonb_typeof(item) IS DISTINCT FROM 'string' OR NOT(k=ANY(available)) OR k=ANY(names) THEN RETURN false; END IF;
  names:=array_append(names,k); sums:=jsonb_set(sums,ARRAY[k],to_jsonb('0'::text));
 END LOOP;
 IF cardinality(names)>0 AND jsonb_array_length(rows)=0 THEN RETURN false; END IF;
 FOR r IN SELECT value FROM jsonb_array_elements(rows) LOOP
  v:=r->'values';
  FOR calc IN SELECT value FROM jsonb_array_elements(calculations) LOOP
   k:=calc->>'target'; expr:=calc->'expression'; l:=expr->>'left'; rr:=expr->>'right'; op:=expr->>'op';
   IF NOT finance.form_decimal_valid(v->>l) OR NOT finance.form_decimal_valid(v->>rr) THEN RETURN false; END IF;
   a:=(v->>l)::numeric; b:=(v->>rr)::numeric;
   result:=trim_scale(CASE op WHEN 'add' THEN a+b WHEN 'subtract' THEN a-b ELSE a*b END);
   IF scale(result)>8 OR abs(result)>=100000000000000000000::numeric THEN RETURN false; END IF;
   v:=jsonb_set(v,ARRAY[k],to_jsonb(result::text));
  END LOOP;
  FOREACH k IN ARRAY names LOOP
   IF NOT finance.form_decimal_valid(v->>k) THEN RETURN false; END IF;
   result:=trim_scale((sums->>k)::numeric+(v->>k)::numeric);
   IF scale(result)>8 OR abs(result)>=100000000000000000000::numeric THEN RETURN false; END IF;
   sums:=jsonb_set(sums,ARRAY[k],to_jsonb(result::text));
  END LOOP;
 END LOOP;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION finance.form_table_calculations_valid(jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.form_table_calculations_valid(jsonb,jsonb) TO finance_workflow_writer;
CREATE OR REPLACE FUNCTION finance.form_values_valid(def jsonb,vals jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE field jsonb; k text; ty text; x jsonb; s text; visible text[]:=ARRAY[]::text[]; known text[]:=ARRAY[]::text[]; cond jsonb; show boolean; spec jsonb; row_schema jsonb; row_value jsonb; row_id uuid; row_ids uuid[]; lo integer; hi integer;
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
   WHEN 'table' THEN
    spec:=field->'table'; row_schema:=spec->'row_schema';
    IF jsonb_typeof(spec) IS DISTINCT FROM 'object' OR jsonb_typeof(row_schema->'fields') IS DISTINCT FROM 'array'
     OR jsonb_typeof(x) IS DISTINCT FROM 'array'
     OR COALESCE(spec->>'min_rows','') !~ '^[0-9]{1,4}$'
     OR COALESCE(spec->>'max_rows','') !~ '^[0-9]{1,4}$'
    THEN RETURN false; END IF;
    lo:=(spec->>'min_rows')::integer; hi:=(spec->>'max_rows')::integer;
    IF hi NOT BETWEEN 1 AND 5000 OR lo>hi OR jsonb_array_length(x) NOT BETWEEN lo AND hi
     OR jsonb_array_length(row_schema->'fields') NOT BETWEEN 1 AND 256
     OR EXISTS(SELECT 1 FROM jsonb_array_elements(row_schema->'fields') f WHERE f->>'type'='table')
    THEN RETURN false; END IF;
    row_ids:=ARRAY[]::uuid[];
    FOR row_value IN SELECT value FROM jsonb_array_elements(x) LOOP
     IF jsonb_typeof(row_value) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
     IF NOT(row_value?&ARRAY['id','values'])
      OR EXISTS(SELECT 1 FROM jsonb_object_keys(row_value) keys(name) WHERE keys.name NOT IN ('id','values'))
      OR jsonb_typeof(row_value->'id') IS DISTINCT FROM 'string'
      OR COALESCE(row_value->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR jsonb_typeof(row_value->'values') IS DISTINCT FROM 'object'
     THEN RETURN false; END IF;
     row_id:=(row_value->>'id')::uuid;
     IF row_id='00000000-0000-0000-0000-000000000000'::uuid OR row_id=ANY(row_ids)
      OR NOT finance.form_values_valid(row_schema,row_value->'values')
     THEN RETURN false; END IF;
     row_ids:=array_append(row_ids,row_id);
    END LOOP;
    IF NOT finance.form_table_calculations_valid(spec,x) THEN RETURN false; END IF;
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
