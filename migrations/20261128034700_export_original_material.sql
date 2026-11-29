-- E20: load only original documents named in the sealed export material.
-- Reuse the existing leased-job gate; never grant direct worker blob access.
CREATE FUNCTION finance.runtime_export_originals(t uuid,c uuid,j uuid,f bigint,w uuid)
RETURNS TABLE(document_id uuid,revision_id uuid,generation bigint,mime text,sha256 text,byte_count bigint,object_version text,content bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT b.id,r.revision_id,b.generation,b.mime,encode(b.sha256_digest,'hex'),b.byte_count,b.object_version,b.synthetic_bytes
 FROM finance.runtime_export_material(t,c,j,f,w) gate
 CROSS JOIN LATERAL jsonb_array_elements(gate.material->'documents') doc
 JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(t,c,(doc->>'id')::uuid)
 JOIN finance.document_ref r ON (r.tenant_id,r.company_id,r.id)=(b.tenant_id,b.company_id,b.id)
 JOIN finance.upload_intent u ON (u.tenant_id,u.company_id,u.id)=(b.tenant_id,b.company_id,b.id)
 WHERE r.revision_id=(gate.material->>'revision')::uuid AND r.dossier_id=(gate.material->>'dossier')::uuid
 AND (u.revision_id,u.dossier_id,u.generation,u.document_kind)=(r.revision_id,r.dossier_id,b.generation,doc->>'kind')
 AND u.state='FINALIZED' AND b.scan_state='CLEAN' AND u.declared_sha256=b.sha256_digest
 AND (b.mime,b.byte_count,encode(b.sha256_digest,'hex'))=(doc->>'mime',(doc->>'bytes')::bigint,doc->>'sha256')
 ORDER BY b.id
$$;
ALTER FUNCTION finance.runtime_export_originals(uuid,uuid,uuid,bigint,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_export_originals(uuid,uuid,uuid,bigint,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_export_originals(uuid,uuid,uuid,bigint,uuid) TO finance_job_worker;
