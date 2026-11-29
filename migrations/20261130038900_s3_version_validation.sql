-- Immutable-by-worker version receipt; only the trusted completion RPC role
-- can write it, and each completion checks the active lease and unset receipt.
ALTER TABLE finance.job ADD COLUMN processing_dossier_version bigint
 CHECK(processing_dossier_version BETWEEN 1 AND 9007199254740991);
GRANT UPDATE(processing_dossier_version) ON finance.job TO finance_workflow_writer;
-- PostgreSQL ARE repetition counts cannot exceed 255. Preserve the
-- original 1..1024-byte printable ASCII contract without a bounded regex.
ALTER TABLE finance.document_blob DROP CONSTRAINT document_storage_identity,
 ADD CONSTRAINT document_storage_identity CHECK(
 (storage_backend='SYNTHETIC_DB_ONLY' AND synthetic_bytes IS NOT NULL AND staging_version IS NULL AND object_version IS NULL)
 OR (storage_backend='S3_VERSIONED' AND synthetic_bytes IS NULL
 AND staging_version IS NOT NULL AND octet_length(staging_version) BETWEEN 1 AND 1024
 AND staging_version COLLATE "C" ~ '^[!-~]+$' AND staging_version<>'null'
 AND object_version IS NOT NULL AND octet_length(object_version) BETWEEN 1 AND 1024
 AND object_version COLLATE "C" ~ '^[!-~]+$' AND object_version<>'null')
 );
CREATE OR REPLACE FUNCTION finance.runtime_attach_s3_original(t uuid,c uuid,a uuid,d uuid,doc uuid,g bigint,j uuid,stage text,original text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE u finance.upload_intent%ROWTYPE;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR stage IS NULL OR original IS NULL OR octet_length(stage) NOT BETWEEN 1 AND 1024 OR octet_length(original) NOT BETWEEN 1 AND 1024
 OR stage COLLATE "C" !~ '^[!-~]+$' OR original COLLATE "C" !~ '^[!-~]+$'
 OR stage='null' OR original='null' OR g<1 OR j IS NULL
 THEN RAISE EXCEPTION 'invalid storage receipt' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM finance.dossier ds WHERE (ds.tenant_id,ds.company_id,ds.id,ds.owner_id)=(t,c,d,a) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'dossier forbidden' USING ERRCODE='42501'; END IF;
 SELECT * INTO u FROM finance.upload_intent WHERE (tenant_id,company_id,actor_id,dossier_id,id,generation)=(t,c,a,d,doc,g) FOR UPDATE;
 IF NOT FOUND OR u.state<>'FINALIZED' OR NOT EXISTS(SELECT 1 FROM finance.runtime_storage_metadata(t,c,a,d,doc,g))
 OR NOT EXISTS(SELECT 1 FROM finance.outbox o JOIN finance.idempotency_record ir
 ON (ir.tenant_id,ir.company_id,ir.actor_id,ir.operation_id,ir.result_id)=(o.tenant_id,o.company_id,a,'document.finalize',doc)
 WHERE (o.tenant_id,o.company_id,o.id,o.resource_id,o.event_type)=(t,c,j,doc,'DOCUMENT_FINALIZE_REQUESTED')
 AND ir.result_payload->>'id'=j::text)
 THEN RAISE EXCEPTION 'finalize receipt not current' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,storage_backend,staging_version,object_version)
 VALUES(t,c,doc,g,u.declared_bytes,u.declared_sha256,u.declared_mime,'S3_VERSIONED',stage,original);
 INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id)
 VALUES(t,c,doc,d,u.revision_id);
END $$;
ALTER FUNCTION finance.runtime_attach_s3_original(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text) OWNER TO finance_document_writer;
REVOKE ALL ON FUNCTION finance.runtime_attach_s3_original(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_attach_s3_original(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text) TO finance_runtime;


-- Disambiguate the scan source IDs from dossier columns.
CREATE OR REPLACE FUNCTION finance.complete_s3_scan(t uuid,c uuid,j uuid,f bigint,w uuid,doc uuid,g bigint,v text,h text,verdict text,engine text)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE source_dossier uuid; source_revision uuid;
BEGIN
 IF NOT finance.worker_scope_allowed(t,c)
 OR verdict IS NULL OR verdict NOT IN ('CLEAN','REJECTED')
 OR h IS NULL OR h !~ '^[a-f0-9]{64}$' OR engine IS NULL OR engine !~ '^[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'scan authority or result' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM finance.job q JOIN finance.outbox o ON (o.tenant_id,o.company_id,o.id)=(q.tenant_id,q.company_id,q.id)
 WHERE (q.tenant_id,q.company_id,q.id,q.fence,q.leased_by)=(t,c,j,f,w)
 AND q.state='LEASED' AND q.lease_until>clock_timestamp() AND o.resource_id=doc AND o.event_type='DOCUMENT_FINALIZE_REQUESTED'
 FOR UPDATE OF q;
 IF NOT FOUND THEN RAISE EXCEPTION 'stale scan lease' USING ERRCODE='40001'; END IF;
 SELECT r.dossier_id,r.revision_id INTO source_dossier,source_revision FROM finance.document_ref r
 WHERE (r.tenant_id,r.company_id,r.id)=(t,c,doc);
 IF NOT FOUND THEN RAISE EXCEPTION 'scan source not found' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM finance.dossier ds JOIN finance.dossier_revision dr
 ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(ds.tenant_id,ds.company_id,ds.id,ds.revision)
 WHERE (ds.tenant_id,ds.company_id,ds.id,dr.id)=(t,c,source_dossier,source_revision)
 AND ds.status IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE') FOR UPDATE OF ds;
 IF NOT FOUND THEN RAISE EXCEPTION 'stale document revision' USING ERRCODE='23514'; END IF;
 UPDATE finance.document_blob b SET scan_state=verdict,scan_engine='CLAMAV',scan_engine_digest=decode(engine,'hex'),scanned_at=clock_timestamp()
 WHERE (b.tenant_id,b.company_id,b.id,b.generation,b.object_version)=(t,c,doc,g,v)
 AND b.sha256_digest=decode(h,'hex') AND b.storage_backend='S3_VERSIONED' AND b.scan_state='QUARANTINED';
 IF NOT FOUND THEN RAISE EXCEPTION 'source no longer quarantined' USING ERRCODE='23514'; END IF;
 -- Bind this evidence epoch to the exact active, fenced job and next version.
 UPDATE finance.job q SET processing_dossier_version=ds.version+1
 FROM finance.dossier ds
 WHERE (q.tenant_id,q.company_id,q.id,q.fence,q.leased_by)=(t,c,j,f,w)
 AND (ds.tenant_id,ds.company_id,ds.id)=(t,c,source_dossier)
 AND q.state='LEASED' AND q.lease_until>clock_timestamp()
 AND q.processing_dossier_version IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'processing version receipt unavailable' USING ERRCODE='40001'; END IF;
 UPDATE finance.dossier SET status=CASE WHEN status='REVIEWABLE' THEN 'DRAFT' ELSE status END,version=version+1,updated_at=GREATEST(updated_at,clock_timestamp())
 WHERE (tenant_id,company_id,id)=(t,c,source_dossier) AND version<9007199254740991;
 IF NOT FOUND THEN RAISE EXCEPTION 'dossier version exhausted' USING ERRCODE='23514'; END IF;
 UPDATE finance.job_attempt SET state='SUCCEEDED',finished_at=clock_timestamp()
 WHERE (tenant_id,company_id,job_id,fence,worker_id)=(t,c,j,f,w) AND state='ACTIVE';
 IF NOT FOUND THEN RAISE EXCEPTION 'stale scan attempt' USING ERRCODE='40001'; END IF;
 UPDATE finance.job SET state='SUCCEEDED',leased_by=NULL,lease_until=NULL
 WHERE (tenant_id,company_id,id,fence,leased_by)=(t,c,j,f,w) AND state='LEASED' AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'stale scan lease' USING ERRCODE='40001'; END IF;
 INSERT INTO finance.inbox(tenant_id,company_id,event_id,fence) VALUES(t,c,j,f);
END $$;
ALTER FUNCTION finance.complete_s3_scan(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,text,text) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.complete_s3_scan(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.complete_s3_scan(uuid,uuid,uuid,bigint,uuid,uuid,bigint,text,text,text,text) TO finance_job_worker;


-- Keep original transition guard and require typed command receipts for new paths.
CREATE OR REPLACE FUNCTION finance.prototype_dossier_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE allowed boolean;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.version<>0 THEN RAISE EXCEPTION 'initial dossier version' USING ERRCODE='23514'; END IF;
  NEW.initial_updated_at:=NEW.updated_at;
  RETURN NEW;
 END IF;
 IF (NEW.tenant_id,NEW.company_id,NEW.id,NEW.owner_id,NEW.code,NEW.kind,NEW.initial_updated_at)
  IS DISTINCT FROM
  (OLD.tenant_id,OLD.company_id,OLD.id,OLD.owner_id,OLD.code,OLD.kind,OLD.initial_updated_at)
  OR NEW.version<>OLD.version+1 OR NEW.updated_at<OLD.updated_at THEN
   RAISE EXCEPTION 'invalid dossier mutation' USING ERRCODE='23514'; END IF;
 IF current_user<>'finance_workflow_writer' THEN
  IF (NEW.status,NEW.revision) IS DISTINCT FROM (OLD.status,OLD.revision) THEN
   RAISE EXCEPTION 'workflow mutation requires command boundary' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 allowed:=(OLD.status,NEW.status) IN (
  ('DRAFT','PROCESSING'),('DRAFT','CANCELLED'),('NEEDS_INPUT','PROCESSING'),
  ('NEEDS_INPUT','CANCELLED'),('PROCESSING','REVIEWABLE'),('PROCESSING','NEEDS_INPUT'),
  ('REVIEWABLE','READY'),('REVIEWABLE','DRAFT'),('REVIEWABLE','CANCELLED'),
  ('READY','EXPORTED'),('READY','DRAFT'),('READY','CANCELLED'),
  ('EXPORTED','HANDED_OFF'),('EXPORTED','DRAFT'),('EXPORTED','CANCELLED'),
  ('HANDED_OFF','ACCOUNTING_REVIEW'),('ACCOUNTING_REVIEW','ACCEPTED'),
  ('ACCOUNTING_REVIEW','RETURNED'),('RETURNED','DRAFT'),('RETURNED','CANCELLED'));
 IF (OLD.status,NEW.status) IN (('DRAFT','DRAFT'),('NEEDS_INPUT','DRAFT')) THEN
  allowed:=NEW.revision=OLD.revision+1;
 END IF;
 -- New same-revision form saves require the immutable receipt created by
 -- the authorized command in the same transaction.
 IF OLD.status='DRAFT' AND NEW.status='DRAFT' AND NEW.revision=OLD.revision THEN
  allowed:=EXISTS(SELECT 1 FROM finance.revision_form_value x JOIN finance.dossier_revision dr
   ON (dr.tenant_id,dr.company_id,dr.id)=(x.tenant_id,x.company_id,x.revision_id)
   WHERE (x.tenant_id,x.company_id,x.dossier_id,x.actor_id,x.expected_version,x.dossier_version,dr.number)=
    (OLD.tenant_id,OLD.company_id,OLD.id,OLD.owner_id,OLD.version,NEW.version,OLD.revision));
 END IF;
 -- Reservation commands must invalidate preflight on the same revision.
 -- Accept only the exact versioned receipt created by an independent,
 -- currently authorized finance approver; never grant a generic DRAFT edit.
 IF NEW.status='DRAFT' AND NEW.revision=OLD.revision
 AND OLD.status IN ('DRAFT','NEEDS_INPUT') AND NOT allowed THEN
  allowed:=EXISTS(
   SELECT 1 FROM finance.reservation r JOIN finance.dossier_revision dr
    ON (dr.tenant_id,dr.company_id,dr.id)=(r.tenant_id,r.company_id,r.revision_id)
   JOIN finance.membership m ON (m.tenant_id,m.company_id,m.actor_id)=
    (r.tenant_id,r.company_id,finance.scope_actor())
   WHERE (r.tenant_id,r.company_id,dr.dossier_id,dr.number)=
    (OLD.tenant_id,OLD.company_id,OLD.id,OLD.revision)
   AND m.actor_id<>OLD.owner_id AND m.role='FINANCE_APPROVER' AND m.active
   AND m.valid_from<=clock_timestamp()
   AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp())
   AND (
    (OLD.status='DRAFT' AND r.state='RESERVED' AND r.remaining=r.amount
     AND r.binding_actor_id=m.actor_id AND r.binding_version=NEW.version
     AND r.binding_policy_id IS NOT NULL AND r.binding_request_hash IS NOT NULL
     AND r.binding_material_hash IS NOT NULL)
    OR (r.state='RELEASED' AND r.remaining=0
     AND r.release_actor_id=m.actor_id AND r.release_version=NEW.version
     AND r.release_request_hash IS NOT NULL AND r.binding_policy_id IS NOT NULL
     AND EXISTS(SELECT 1 FROM finance.allocation_effect e
       WHERE (e.tenant_id,e.company_id,e.reservation_id,e.revision_id)=
        (r.tenant_id,r.company_id,r.id,r.revision_id)
       AND e.kind='RELEASE' AND e.amount=r.amount AND e.reverses IS NULL))
   ));
 END IF;
 -- A completed scan/OCR may advance the evidence epoch without changing
 -- status. Only the exact current-version receipt from a live fenced job
 -- scoped to this document and revision permits that same-status update.
 IF NOT allowed AND NEW.status=OLD.status AND NEW.revision=OLD.revision
 AND OLD.status IN ('DRAFT','PROCESSING','NEEDS_INPUT')
 AND finance.worker_scope_allowed(OLD.tenant_id,OLD.company_id) THEN
  allowed:=EXISTS(
   SELECT 1 FROM finance.job q JOIN finance.outbox o
    ON (o.tenant_id,o.company_id,o.id)=(q.tenant_id,q.company_id,q.id)
   JOIN finance.document_ref r ON (r.tenant_id,r.company_id,r.id)=(o.tenant_id,o.company_id,o.resource_id)
   JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.id)=(r.tenant_id,r.company_id,r.revision_id)
   WHERE (q.tenant_id,q.company_id,r.dossier_id,dr.number,q.processing_dossier_version)=
    (OLD.tenant_id,OLD.company_id,OLD.id,OLD.revision,NEW.version)
   AND q.state='LEASED' AND q.lease_until>clock_timestamp()
   AND o.event_type IN ('DOCUMENT_FINALIZE_REQUESTED','OCR_REQUESTED','CLASSIFY_REQUESTED','EXTRACT_REQUESTED')
  );
 END IF;
 IF OLD.status='DRAFT' AND NEW.status='REVIEWABLE' AND NEW.revision=OLD.revision THEN
  allowed:=EXISTS(SELECT 1 FROM finance.check_run cr JOIN finance.dossier_revision dr
   ON (dr.tenant_id,dr.company_id,dr.id)=(cr.tenant_id,cr.company_id,cr.revision_id)
   WHERE (cr.tenant_id,cr.company_id,cr.dossier_id,cr.actor_id,cr.dossier_version,dr.number)=
    (OLD.tenant_id,OLD.company_id,OLD.id,OLD.owner_id,NEW.version,OLD.revision)
   AND NOT cr.blocked AND EXISTS(SELECT 1 FROM finance.check_result x WHERE (x.tenant_id,x.company_id,x.run_id)=(cr.tenant_id,cr.company_id,cr.id))
   AND NOT EXISTS(SELECT 1 FROM finance.check_result x WHERE (x.tenant_id,x.company_id,x.run_id)=(cr.tenant_id,cr.company_id,cr.id)
     AND x.severity='BLOCK' AND x.outcome NOT IN ('PASS','NOT_APPLICABLE') AND NOT finance.check_waiver_effective(cr.tenant_id,cr.company_id,cr.id,x.rule_key)));
 END IF;
 IF NEW.status IN ('READY','EXPORTED','HANDED_OFF','ACCEPTED') AND NEW.status<>OLD.status THEN
  IF EXISTS(SELECT 1 FROM finance.dossier_snapshot s JOIN finance.dossier_revision dr
    ON (dr.tenant_id,dr.company_id,dr.id)=(s.tenant_id,s.company_id,s.revision_id)
    JOIN finance.check_waiver_binding b ON (b.tenant_id,b.company_id,b.run_id)=(s.tenant_id,s.company_id,s.check_run_id)
    WHERE (s.tenant_id,s.company_id,s.dossier_id,dr.number)=(OLD.tenant_id,OLD.company_id,OLD.id,OLD.revision)
    AND s.id=(SELECT ss.id FROM finance.dossier_snapshot ss WHERE (ss.tenant_id,ss.company_id,ss.dossier_id,ss.revision_id)=(s.tenant_id,s.company_id,s.dossier_id,s.revision_id) ORDER BY ss.sealed_at DESC,ss.id DESC LIMIT 1)
    AND NOT finance.check_waiver_effective(s.tenant_id,s.company_id,s.check_run_id,b.rule_key))
  THEN RAISE EXCEPTION 'sealed waiver expired or no longer authorized' USING ERRCODE='23514'; END IF;
 END IF;
 IF NOT allowed OR NEW.revision<OLD.revision OR NEW.revision>OLD.revision+1
 OR (NEW.revision=OLD.revision+1 AND NEW.status<>'DRAFT') THEN
  RAISE EXCEPTION 'invalid dossier workflow transition' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance.complete_local_ocr(t uuid,c uuid,j uuid,f bigint,w uuid,
 doc uuid,rev uuid,g bigint,source bytea,model bytea,config bytea,blocks jsonb,fields jsonb,classification jsonb,pages integer,kind text,evt text,advisory jsonb,rendered bytea)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE jobrow finance.job%ROWTYPE; b finance.document_blob%ROWTYPE; p jsonb; entry jsonb; idx integer; block_page integer;
 rect integer[]; ref_ids integer[]; page_no integer; field_count integer:=0; run_id uuid:=j;
 payload_digest bytea; source_dossier uuid; expected_paths text[];
BEGIN
 IF t IS DISTINCT FROM finance.scope_tenant() OR c IS DISTINCT FROM finance.scope_company()
 OR NOT finance.worker_scope_allowed(t,c)
 THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 IF current_setting('transaction_isolation')<>'read committed'
 OR t IS NULL OR c IS NULL OR j IS NULL OR w IS NULL OR doc IS NULL OR rev IS NULL OR f IS NULL OR g IS NULL
 OR source IS NULL OR octet_length(source)<>32 OR model IS NULL OR octet_length(model)<>32
 OR config IS NULL OR octet_length(config)<>32
 OR pages IS NULL OR pages NOT BETWEEN 1 AND 200 OR kind IS NULL OR evt IS NULL OR evt NOT IN ('OCR_REQUESTED','CLASSIFY_REQUESTED','EXTRACT_REQUESTED')
 OR jsonb_typeof(classification) IS DISTINCT FROM 'array' OR jsonb_array_length(classification)<>pages OR octet_length(classification::text)>1048576
 OR jsonb_typeof(blocks) IS DISTINCT FROM 'array' OR jsonb_array_length(blocks)>100000
 OR octet_length(blocks::text)>33554432 OR jsonb_typeof(fields) IS DISTINCT FROM 'array'
 OR jsonb_array_length(fields) NOT BETWEEN 1 AND 16 OR octet_length(fields::text)>65536
 THEN RAISE EXCEPTION 'invalid synthetic OCR payload' USING ERRCODE='23514'; END IF;
 SELECT * INTO jobrow FROM finance.job WHERE tenant_id=t AND company_id=c AND id=j FOR UPDATE;
 IF NOT FOUND OR jobrow.state<>'LEASED' OR jobrow.fence<>f OR jobrow.leased_by<>w OR jobrow.lease_until<=clock_timestamp()
 THEN RAISE EXCEPTION 'stale OCR lease' USING ERRCODE='40001'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.outbox WHERE tenant_id=t AND company_id=c AND id=j AND resource_id=doc AND event_type=evt)
 THEN RAISE EXCEPTION 'wrong OCR job source' USING ERRCODE='23514'; END IF;
 -- Lock the owner aggregate before checking the current revision and writing.
 SELECT r.dossier_id INTO source_dossier FROM finance.document_ref r
  WHERE (r.tenant_id,r.company_id,r.id,r.revision_id)=(t,c,doc,rev);
 IF NOT FOUND THEN RAISE EXCEPTION 'wrong OCR revision' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM finance.dossier d
  WHERE (d.tenant_id,d.company_id,d.id)=(t,c,source_dossier) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'wrong OCR dossier' USING ERRCODE='23514'; END IF;
 SELECT * INTO b FROM finance.document_blob WHERE tenant_id=t AND company_id=c AND id=doc;
 IF NOT FOUND OR b.generation<>g OR b.sha256_digest<>source OR b.storage_backend NOT IN ('SYNTHETIC_DB_ONLY','S3_VERSIONED')
 OR b.scan_state<>'CLEAN' OR b.mime NOT IN ('image/png','application/pdf','image/jpeg','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
 OR NOT EXISTS(SELECT 1 FROM finance.local_ocr_source(t,c,j,f,w) s
   WHERE s.document_id=doc AND s.revision_id=rev AND s.generation=g AND s.source_digest=source AND s.kind=complete_local_ocr.kind AND s.event_type=evt)
 THEN RAISE EXCEPTION 'wrong OCR source' USING ERRCODE='23514'; END IF;
 expected_paths:=CASE kind
 WHEN 'INVOICE' THEN ARRAY['invoice.number','invoice.date','invoice.supplier','invoice.net','invoice.tax','invoice.total','invoice.currency','invoice.source_key']
 WHEN 'CONTRACT' THEN ARRAY['contract.number','contract.date','contract.supplier','contract.total','contract.currency','contract.installment_key']
 WHEN 'CONTRACT_APPENDIX' THEN ARRAY['contract_appendix.number','contract_appendix.date','contract_appendix.supplier','contract_appendix.total','contract_appendix.currency','contract.installment_key']
 WHEN 'PAYMENT_REQUEST' THEN ARRAY['payment_request.contract_number','payment_request.invoice_number','payment_request.date','payment_request.supplier','payment_request.requested','payment_request.currency','finance.budget_key','payment_request.settlement_snapshot','payment_request.beneficiary_key']
 WHEN 'ADVANCE_REQUEST' THEN ARRAY['advance_request.contract_number','advance_request.date','advance_request.requested','advance_request.currency','finance.budget_key']
 WHEN 'ADVANCE_SETTLEMENT' THEN ARRAY['advance_settlement.contract_number','advance_settlement.date','advance_settlement.requested','advance_settlement.currency','advance_settlement.allocations','advance_settlement.applied','advance_settlement.extra','advance_settlement.beneficiary_key']
 WHEN 'ACCEPTANCE_RECORD' THEN ARRAY['acceptance_record.contract_number','acceptance_record.date','acceptance_record.total','acceptance_record.currency']
 WHEN 'PAYMENT_VOUCHER' THEN ARRAY['payment_voucher.date','payment_voucher.requested','payment_voucher.currency']
 ELSE NULL END;
 IF expected_paths IS NULL OR jsonb_array_length(fields)<>cardinality(expected_paths)
 THEN RAISE EXCEPTION 'unsupported extraction schema' USING ERRCODE='23514'; END IF;
 IF advisory IS NOT NULL AND advisory<>'null'::jsonb THEN
  IF b.storage_backend<>'SYNTHETIC_DB_ONLY' OR jsonb_typeof(advisory) IS DISTINCT FROM 'object'
  OR advisory->>'schema' IS DISTINCT FROM 'finance.ai.advisory.v1' OR octet_length(advisory::text)>65536
  THEN RAISE EXCEPTION 'AI advisory not permitted for this document' USING ERRCODE='23514'; END IF;
 ELSE advisory:=NULL;
 END IF;
 IF (b.mime IN ('application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')) IS DISTINCT FROM (rendered IS NOT NULL)
 OR (rendered IS NOT NULL AND (octet_length(rendered) NOT BETWEEN 5 AND 26214400 OR substring(rendered FROM 1 FOR 5)<>decode('255044462d','hex')))
 THEN RAISE EXCEPTION 'invalid Office evidence derivative' USING ERRCODE='23514'; END IF;
 payload_digest:=sha256(convert_to(jsonb_build_array(blocks,fields,classification,pages,advisory,CASE WHEN rendered IS NOT NULL THEN encode(sha256(rendered),'hex') END)::text,'UTF8'));
 INSERT INTO finance.ocr_run(tenant_id,company_id,id,document_id,revision_id,source_digest,generation,job_id,fence,engine,model_digest,config_digest,page_count,result_digest,classification,ai_advisory,derived_pdf)
 VALUES(t,c,run_id,doc,rev,source,g,j,f,'TESSERACT_LOCAL',model,config,pages,payload_digest,classification,advisory,rendered);
 FOR p IN SELECT value FROM jsonb_array_elements(blocks) LOOP
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR jsonb_typeof(p->'rect') IS DISTINCT FROM 'array'
  OR jsonb_array_length(p->'rect')<>4 OR jsonb_typeof(p->'text') IS DISTINCT FROM 'string'
  THEN RAISE EXCEPTION 'invalid OCR block' USING ERRCODE='23514'; END IF;
  SELECT array_agg(x::integer ORDER BY ord) INTO rect FROM jsonb_array_elements_text(p->'rect') WITH ORDINALITY AS a(x,ord);
  block_page:=(p->>'page')::integer; idx:=(p->>'index')::integer;
  IF block_page IS NULL OR block_page NOT BETWEEN 1 AND pages OR idx IS NULL OR idx NOT BETWEEN 0 AND 9999 THEN RAISE EXCEPTION 'invalid OCR page/index' USING ERRCODE='23514'; END IF;
  INSERT INTO finance.evidence(tenant_id,company_id,id,ocr_run_id,page,block_index,x0,y0,x1,y1,excerpt,confidence)
  VALUES(t,c,gen_random_uuid(),run_id,block_page,idx,rect[1],rect[2],rect[3],rect[4],p->>'text',(p->>'confidence')::integer);

 END LOOP;
 INSERT INTO finance.extraction_run VALUES(t,c,run_id,run_id,'local.rows.v2');
 FOR entry IN SELECT value FROM jsonb_array_elements(fields) LOOP
  IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR jsonb_typeof(entry->'indexes') IS DISTINCT FROM 'array'
  OR jsonb_array_length(entry->'indexes')>16 OR entry->>'path' IS NULL OR NOT (entry->>'path'=ANY(expected_paths)) THEN RAISE EXCEPTION 'invalid extracted field' USING ERRCODE='23514'; END IF;
  SELECT COALESCE(array_agg(x::integer ORDER BY ord),ARRAY[]::integer[]) INTO ref_ids FROM jsonb_array_elements_text(entry->'indexes') WITH ORDINALITY AS a(x,ord);
  page_no:=(entry->>'page')::integer;
  IF (entry->>'state'='CANDIDATE' AND cardinality(ref_ids)=0)
   OR cardinality(ref_ids)<>(SELECT count(DISTINCT k) FROM unnest(ref_ids) k)
   OR EXISTS(SELECT 1 FROM unnest(ref_ids) k WHERE NOT EXISTS(SELECT 1 FROM finance.evidence e
      WHERE e.tenant_id=t AND e.company_id=c AND e.ocr_run_id=run_id AND e.page=page_no AND e.block_index=k))
  THEN RAISE EXCEPTION 'unbound extraction evidence' USING ERRCODE='23514'; END IF;
  INSERT INTO finance.extracted_field VALUES(t,c,run_id,entry->>'path',entry->>'state',entry->>'value',page_no,ref_ids);
  field_count:=field_count+1;
 END LOOP;
 -- Persist a new evidence epoch by advancing the aggregate version. This
 -- invalidates all previous preflight/confirmation receipts.
 -- Bind this evidence epoch to the exact active, fenced job and next version.
 UPDATE finance.job q SET processing_dossier_version=ds.version+1
 FROM finance.dossier ds
 WHERE (q.tenant_id,q.company_id,q.id,q.fence,q.leased_by)=(t,c,j,f,w)
 AND (ds.tenant_id,ds.company_id,ds.id)=(t,c,source_dossier)
 AND q.state='LEASED' AND q.lease_until>clock_timestamp()
 AND q.processing_dossier_version IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'processing version receipt unavailable' USING ERRCODE='40001'; END IF;
 UPDATE finance.dossier SET status=CASE WHEN status='REVIEWABLE' THEN 'DRAFT' ELSE status END,version=version+1,updated_at=GREATEST(updated_at,clock_timestamp())
 WHERE (tenant_id,company_id,id)=(t,c,source_dossier) AND status IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE')
 AND version<9007199254740991;
 IF NOT FOUND THEN RAISE EXCEPTION 'OCR dossier no longer editable' USING ERRCODE='23514'; END IF;
 IF field_count<>cardinality(expected_paths) OR jobrow.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'incomplete result or expired lease' USING ERRCODE='23514'; END IF;
 UPDATE finance.job_attempt SET state='SUCCEEDED',finished_at=clock_timestamp() WHERE tenant_id=t AND company_id=c AND job_id=j AND fence=f AND worker_id=w AND state='ACTIVE';
 IF NOT FOUND THEN RAISE EXCEPTION 'stale OCR attempt' USING ERRCODE='23514'; END IF;
 UPDATE finance.job SET state='SUCCEEDED',leased_by=NULL,lease_until=NULL WHERE tenant_id=t AND company_id=c AND id=j
  AND fence=f AND leased_by=w AND state='LEASED' AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'stale OCR lease' USING ERRCODE='40001'; END IF;
 INSERT INTO finance.inbox(tenant_id,company_id,event_id,fence) VALUES(t,c,j,f);
 RETURN run_id;
END $$;
REVOKE ALL ON FUNCTION finance.complete_local_ocr(uuid,uuid,uuid,bigint,uuid,uuid,uuid,bigint,bytea,bytea,bytea,jsonb,jsonb,jsonb,integer,text,text,jsonb,bytea) FROM PUBLIC;

ALTER FUNCTION finance.complete_local_ocr(uuid,uuid,uuid,bigint,uuid,uuid,uuid,bigint,bytea,bytea,bytea,jsonb,jsonb,jsonb,integer,text,text,jsonb,bytea) OWNER TO finance_workflow_writer;
GRANT EXECUTE ON FUNCTION finance.complete_local_ocr(uuid,uuid,uuid,bigint,uuid,uuid,uuid,bigint,bytea,bytea,bytea,jsonb,jsonb,jsonb,integer,text,text,jsonb,bytea) TO finance_job_worker;
