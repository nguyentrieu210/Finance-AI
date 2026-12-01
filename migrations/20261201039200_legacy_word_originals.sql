-- Additive format admission. Do not release existing quarantined bytes.
-- New API additionally requires FINANCE_LEGACY_DOC_ENABLED=1 and this schema marker.
ALTER TABLE finance.upload_intent DROP CONSTRAINT upload_intent_declared_mime_check,
 ADD CONSTRAINT upload_intent_declared_mime_check CHECK(declared_mime IN (
 'application/pdf','image/jpeg','image/png','application/msword',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));
ALTER TABLE finance.document_blob DROP CONSTRAINT document_blob_mime_check,
 ADD CONSTRAINT document_blob_mime_check CHECK(mime IN (
 'application/pdf','image/jpeg','image/png','application/msword',
 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'));

-- Synthetic database-only byte admission is deliberately unchanged. DOC originals
-- must pass the real versioned object storage validator and malware scanner.

CREATE OR REPLACE FUNCTION finance.runtime_document_pipeline_job(
 t uuid,c uuid,a uuid,d uuid,doc uuid,v bigint,op text,val text,idem text,job_id uuid,cmd uuid,corr uuid
) RETURNS TABLE(id uuid,state text,attempt bigint,progress bigint,dossier_version bigint)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
#variable_conflict use_column
DECLARE
 digest bytea; existing finance.idempotency_record%ROWTYPE; u finance.upload_intent%ROWTYPE;
 ds finance.dossier%ROWTYPE; evt text; payload jsonb; affected bigint;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL OR doc IS NULL OR job_id IS NULL OR cmd IS NULL OR corr IS NULL OR v IS NULL OR v<0
  OR t IS DISTINCT FROM finance.scope_tenant() OR c IS DISTINCT FROM finance.scope_company() OR a IS DISTINCT FROM finance.scope_actor()
  OR op IS NULL OR op NOT IN ('document.ocr','document.classify','document.extract')
  OR val IS NULL OR octet_length(val) NOT BETWEEN 1 AND 4096 OR btrim(val)='' OR val ~ '[[:cntrl:]]'
  OR (op='document.classify' AND val !~ '^[A-Z][A-Z0-9_]{0,63}$')
  OR idem IS NULL OR idem !~ '^[A-Za-z0-9._~-]{1,128}$'
 THEN RAISE EXCEPTION 'invalid document pipeline request' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
  AND m.role='REQUESTER' AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'requester required' USING ERRCODE='42501'; END IF;
 SELECT ds0.* INTO ds FROM finance.dossier ds0 WHERE (ds0.tenant_id,ds0.company_id,ds0.id)=(t,c,d) AND ds0.owner_id=a FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'dossier not found or forbidden' USING ERRCODE='42501'; END IF;
 SELECT ui.* INTO u FROM finance.upload_intent ui WHERE (ui.tenant_id,ui.company_id,ui.id)=(t,c,doc) AND ui.dossier_id=d AND ui.actor_id=a FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'document not found or forbidden' USING ERRCODE='42501'; END IF;

 digest:=sha256(convert_to(op||':'||d::text||':'||doc::text||':'||v::text||':'||val,'UTF8'));
 SELECT ir.* INTO existing FROM finance.idempotency_record ir
  WHERE (ir.tenant_id,ir.company_id,ir.actor_id,ir.operation_id,ir.key)=(t,c,a,op,idem);
 IF FOUND THEN
  IF existing.request_hash<>digest OR existing.result_id<>doc THEN
   RAISE EXCEPTION 'idempotency conflict' USING ERRCODE='23505';
  END IF;
  RETURN QUERY SELECT
   (existing.result_payload->>'id')::uuid,
   existing.result_payload->>'state',
   (existing.result_payload->>'attempt')::bigint,
   (existing.result_payload->>'progress')::bigint,
   (existing.result_payload->>'dossier_version')::bigint;
  RETURN;
 END IF;

 IF u.declared_mime='application/msword' THEN
  RAISE EXCEPTION 'legacy Word pipeline is not enabled; use a verified PDF or DOCX' USING ERRCODE='22023';
 END IF;

 IF u.state='CANCELLED' OR ds.version<>v OR EXISTS(
  SELECT 1 FROM finance.document_blob b WHERE (b.tenant_id,b.company_id,b.id)=(t,c,doc) AND b.scan_state='REJECTED'
 ) THEN
  RAISE EXCEPTION 'document inactive or dossier version conflict' USING ERRCODE='23505';
 END IF;

 IF op='document.classify' THEN
  UPDATE finance.upload_intent ui SET document_kind=val WHERE (ui.tenant_id,ui.company_id,ui.id)=(t,c,doc);
  evt:='CLASSIFY_REQUESTED';
 ELSIF op='document.ocr' THEN
  evt:='OCR_REQUESTED';
 ELSE
  evt:='EXTRACT_REQUESTED';
 END IF;

 UPDATE finance.dossier d2 SET version=v+1,updated_at=clock_timestamp() WHERE (d2.tenant_id,d2.company_id,d2.id)=(t,c,d) AND d2.version=v;
 GET DIAGNOSTICS affected=ROW_COUNT;
 IF affected<>1 THEN RAISE EXCEPTION 'version conflict' USING ERRCODE='23505'; END IF;

 payload:=jsonb_build_object('id',job_id::text,'state','QUEUED','attempt',0,'progress',0,'dossier_version',v+1);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
  VALUES(t,c,cmd,a,cmd,corr,doc,evt);
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
  VALUES(t,c,job_id,cmd,doc,evt);
 INSERT INTO finance.idempotency_record(tenant_id,company_id,actor_id,operation_id,key,request_hash,result_id,result_payload)
  VALUES(t,c,a,op,idem,digest,doc,payload);
 RETURN QUERY SELECT job_id,'QUEUED'::text,0::bigint,0::bigint,v+1;
END $$;

CREATE OR REPLACE FUNCTION finance.package_complete_template_set_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE plan jsonb; originals jsonb; item jsonb; ord bigint; stem text; fmt text;
 names text[]:=ARRAY['request.pdf','evidence-manifest.json','originals-index.json','bundle.zip','bundle-manifest.json'];
 actual text[];
BEGIN
 IF NEW.state<>'READY' THEN RETURN NEW; END IF;
 SELECT s.export_material->'template_plan',s.export_material->'documents' INTO plan,originals
 FROM finance.dossier_snapshot s WHERE (s.tenant_id,s.company_id,s.id)=(NEW.tenant_id,NEW.company_id,NEW.snapshot_id);
 IF plan IS NULL OR jsonb_array_length(plan)<=1 THEN RETURN NEW; END IF;
 IF NEW.artifact_manifest IS NULL OR NEW.artifact_fence IS NULL THEN
  RAISE EXCEPTION 'verified multi-template receipt required' USING ERRCODE='23514'; END IF;
 FOR item,ord IN SELECT p,n FROM jsonb_array_elements(plan) WITH ORDINALITY z(p,n) LOOP
  stem:=CASE WHEN ord=1 THEN 'request' ELSE 'template-'||lpad(ord::text,2,'0') END;
  fmt:=lower(item->>'format');
  IF fmt NOT IN ('docx','xlsx','pdf') THEN RAISE EXCEPTION 'invalid sealed template format' USING ERRCODE='23514'; END IF;
  IF ord>1 THEN names:=array_append(names,stem||'.pdf'); END IF;
  IF fmt<>'pdf' THEN names:=array_append(names,stem||'.'||fmt); END IF;
 END LOOP;
 FOR item IN SELECT value FROM jsonb_array_elements(originals) LOOP
  fmt:=CASE item->>'mime'
   WHEN 'application/msword' THEN 'doc'
   WHEN 'application/pdf' THEN 'pdf' WHEN 'image/jpeg' THEN 'jpg' WHEN 'image/png' THEN 'png'
   WHEN 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' THEN 'docx'
   WHEN 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' THEN 'xlsx' END;
  IF fmt IS NULL THEN RAISE EXCEPTION 'invalid original mime' USING ERRCODE='23514'; END IF;
  names:=array_append(names,'original-'||(item->>'id')||'.'||fmt);
 END LOOP;
 SELECT array_agg(x->>'name' ORDER BY x->>'name' COLLATE "C") INTO actual FROM jsonb_array_elements(NEW.artifact_manifest) x;
 IF actual IS DISTINCT FROM ARRAY(SELECT n FROM unnest(names) n ORDER BY n COLLATE "C")
 THEN RAISE EXCEPTION 'incomplete template set receipt' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

-- A constant capability marker, installed only by this transaction.
CREATE FUNCTION finance.legacy_word_originals_schema_v1() RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$ SELECT true $$;
REVOKE ALL ON FUNCTION finance.legacy_word_originals_schema_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.legacy_word_originals_schema_v1() TO finance_runtime;
