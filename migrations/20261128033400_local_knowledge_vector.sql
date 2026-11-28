-- Local, deterministic character-trigram features; NOT a semantic AI model.
-- The algorithm is versioned by the function/column name and does not use network egress.
CREATE FUNCTION finance.lexical_vector_v1(body text) RETURNS finance.vector
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
 WITH normalized AS (
  SELECT regexp_replace(lower(body),'[[:space:]]+',' ','g') AS txt
 ), buckets AS (
  SELECT get_byte(sha256(convert_to(substring(n.txt FROM g.pos FOR 3),'UTF8')),0) AS bucket,count(*) AS weight
  FROM normalized n CROSS JOIN LATERAL generate_series(1,greatest(1,char_length(n.txt)-2)) AS g(pos)
  GROUP BY 1
 )
 SELECT array_agg(coalesce(b.weight,0)::real ORDER BY s.bucket)::finance.vector
 FROM generate_series(0,255) AS s(bucket) LEFT JOIN buckets b ON b.bucket=s.bucket
$$;
ALTER TABLE finance.policy_lexical_chunk
 ADD COLUMN lexical_vector_v1 finance.vector(256) GENERATED ALWAYS AS (finance.lexical_vector_v1(excerpt)) STORED;
REVOKE ALL ON FUNCTION finance.lexical_vector_v1(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.lexical_vector_v1(text) TO finance_job_worker,finance_runtime;
