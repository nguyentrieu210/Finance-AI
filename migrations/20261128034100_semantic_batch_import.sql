-- Offline embedding integration. Approval rows are operator-managed and no
-- approval is created by this migration. No network or automatic model invocation.
CREATE FUNCTION finance.pending_semantic_chunks(t uuid,c uuid,m bytea,p uuid,n integer)
RETURNS TABLE(policy_id uuid,policy_version bigint,clause_id uuid,ordinal integer,excerpt text,excerpt_sha256 text,source_sha256 text,source_page integer,dimensions integer)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR m IS NULL OR octet_length(m)<>32 OR n IS NULL OR n NOT BETWEEN 1 AND 50
 OR NOT COALESCE(finance.worker_scope_allowed(t,c),false) THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.knowledge_model_approval a WHERE (a.tenant_id,a.company_id,a.model_digest)=(t,c,m))
 THEN RAISE EXCEPTION 'model not approved' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT x.policy_id,pv.aggregate_version,x.clause_id,x.ordinal,x.excerpt,
 encode(sha256(convert_to(x.excerpt,'UTF8')),'hex'),encode(cl.source_digest,'hex'),cl.source_page,a.dimensions
 FROM finance.policy_lexical_chunk x
 JOIN finance.policy_version pv ON (pv.tenant_id,pv.company_id,pv.id)=(x.tenant_id,x.company_id,x.policy_id)
 JOIN finance.policy_clause cl ON (cl.tenant_id,cl.company_id,cl.policy_id,cl.id)=(x.tenant_id,x.company_id,x.policy_id,x.clause_id)
 JOIN finance.knowledge_model_approval a ON (a.tenant_id,a.company_id,a.model_digest)=(x.tenant_id,x.company_id,m)
 WHERE (x.tenant_id,x.company_id)=(t,c) AND pv.state='PUBLISHED' AND (p IS NULL OR p=x.policy_id)
 AND NOT EXISTS(SELECT 1 FROM finance.policy_semantic_chunk s WHERE
 (s.tenant_id,s.company_id,s.policy_id,s.clause_id,s.ordinal,s.model_digest)=(x.tenant_id,x.company_id,x.policy_id,x.clause_id,x.ordinal,m))
 ORDER BY x.policy_id,x.clause_id,x.ordinal LIMIT n;
END $$;
REVOKE ALL ON FUNCTION finance.pending_semantic_chunks(uuid,uuid,bytea,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.pending_semantic_chunks(uuid,uuid,bytea,uuid,integer) TO finance_job_worker;

-- Atomic bounded batch import. Recheck publication and exact version for every
-- row, reject extra keys, malformed values, mismatched dimensions and duplicates.
CREATE FUNCTION finance.import_semantic_batch(t uuid,c uuid,m bytea,items jsonb)
RETURNS TABLE(chunk_id uuid,policy_id uuid,clause_id uuid,ordinal integer)
LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE item jsonb; pid uuid; cl uuid; ord integer; ver bigint; h bytea; v finance.vector;
 seen text[]:=ARRAY[]::text[]; k text; dims integer; i uuid;
BEGIN
 IF t IS NULL OR c IS NULL OR m IS NULL OR octet_length(m)<>32
 OR NOT COALESCE(finance.worker_scope_allowed(t,c),false)
 THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(items) IS DISTINCT FROM 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 50
 OR octet_length(items::text)>4194304 THEN RAISE EXCEPTION 'invalid embedding batch' USING ERRCODE='22023'; END IF;
 SELECT a.dimensions INTO dims FROM finance.knowledge_model_approval a WHERE (a.tenant_id,a.company_id,a.model_digest)=(t,c,m);
 IF NOT FOUND THEN RAISE EXCEPTION 'model not approved' USING ERRCODE='42501'; END IF;
 FOR item IN SELECT value FROM jsonb_array_elements(items) ORDER BY value->>'policy_id',value->>'clause_id',value->>'ordinal' LOOP
  IF jsonb_typeof(item) IS DISTINCT FROM 'object'
  OR NOT(item ?& ARRAY['policy_id','policy_version','clause_id','ordinal','excerpt_sha256','embedding'])
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(item) AS keys(name) WHERE keys.name<>ALL(ARRAY['policy_id','policy_version','clause_id','ordinal','excerpt_sha256','embedding']))
  OR jsonb_typeof(item->'embedding') IS DISTINCT FROM 'array'
  OR jsonb_array_length(item->'embedding')<>dims
  OR EXISTS(SELECT 1 FROM jsonb_array_elements(item->'embedding') AS n(value)
    WHERE jsonb_typeof(n.value)<>'number')
  OR item->>'excerpt_sha256' IS NULL OR item->>'excerpt_sha256' !~ '^[0-9a-f]{64}$'
  THEN RAISE EXCEPTION 'invalid embedding row' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements_text(item->'embedding') AS n(value) WHERE abs(n.value::numeric)>1000000)
  THEN RAISE EXCEPTION 'embedding magnitude' USING ERRCODE='22023'; END IF;
  pid:=(item->>'policy_id')::uuid; cl:=(item->>'clause_id')::uuid; ord:=(item->>'ordinal')::integer;
  ver:=(item->>'policy_version')::bigint; h:=decode(item->>'excerpt_sha256','hex');
  v:=(item->'embedding')::text::finance.vector;
  IF pid IS NULL OR cl IS NULL OR ord IS NULL OR ord NOT BETWEEN 0 AND 127 OR ver IS NULL OR ver<1
  OR finance.vector_norm(v)<1e-12 THEN RAISE EXCEPTION 'invalid embedding locator' USING ERRCODE='22023'; END IF;
  k:=pid::text||'/'||cl::text||'/'||ord::text;
  IF k=ANY(seen) THEN RAISE EXCEPTION 'duplicate embedding locator' USING ERRCODE='22023'; END IF;
  seen:=array_append(seen,k);
  IF NOT EXISTS(SELECT 1 FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id,pv.aggregate_version,pv.state)=(t,c,pid,ver,'PUBLISHED'))
  THEN RAISE EXCEPTION 'stale policy embedding' USING ERRCODE='23514'; END IF;
  i:=finance.import_policy_semantic_vector(t,c,pid,cl,ord,m,h,v);
  RETURN QUERY SELECT i,pid,cl,ord;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION finance.import_semantic_batch(uuid,uuid,bytea,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.import_semantic_batch(uuid,uuid,bytea,jsonb) TO finance_job_worker;
