-- E21 advisory exact document reuse signal, derived only from sealed
-- CLEAN-source metadata. No other dossier ID, content or vendor PII exposed.
-- Blocking findings remain the responsibility of approved preflight rules.
CREATE INDEX risk_sealed_document_lookup ON finance.dossier_snapshot
 USING gin ((export_material->'documents') jsonb_path_ops)
 WHERE export_material IS NOT NULL;
GRANT INSERT ON finance.risk_signal TO finance_risk_writer;
CREATE POLICY risk_writer_signal_insert ON finance.risk_signal FOR INSERT TO finance_risk_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND severity='WARNING' AND code='DUPLICATE_DOCUMENT_BYTES');
CREATE UNIQUE INDEX risk_duplicate_document_once ON finance.risk_signal(tenant_id,company_id,snapshot_id,code)
 WHERE code='DUPLICATE_DOCUMENT_BYTES';
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'RISK_SIGNAL_CREATED');
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.outbox'::regclass AND conname='outbox_event_type_check';
 EXECUTE 'ALTER TABLE finance.outbox DROP CONSTRAINT outbox_event_type_check';
 EXECUTE format('ALTER TABLE finance.outbox ADD CONSTRAINT outbox_event_type_check CHECK ((%s) OR event_type=%L)',expr,'RISK_SIGNAL_CREATED');
END $$;
CREATE POLICY risk_signal_audit_insert ON finance.audit_event FOR INSERT TO finance_risk_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
  AND actor_id=finance.scope_actor() AND action='RISK_SIGNAL_CREATED');
CREATE POLICY risk_signal_outbox_insert ON finance.outbox FOR INSERT TO finance_risk_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND event_type='RISK_SIGNAL_CREATED');

CREATE FUNCTION finance.detect_sealed_document_reuse() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE hit jsonb; own_evidence uuid[]; signal uuid:=gen_random_uuid(); actor uuid:=finance.scope_actor();
BEGIN
 IF NEW.export_material IS NULL THEN RETURN NEW; END IF;
 IF (NEW.tenant_id,NEW.company_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company())
 OR actor IS NULL OR NOT EXISTS(SELECT 1 FROM finance.dossier d WHERE
 (d.tenant_id,d.company_id,d.id,d.owner_id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_id,actor))
 THEN RAISE EXCEPTION 'risk signal scope' USING ERRCODE='42501'; END IF;
 -- Serialize company-level reuse detection so concurrent seals cannot both miss a prior match.
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.risk.document-reuse/v1/'||NEW.tenant_id||'/'||NEW.company_id,0));
 -- Same-company exact byte matches only; exclude all revisions of this dossier.
 -- The bounded current document array is already checked by workflow sealing.
 SELECT doc INTO hit FROM jsonb_array_elements(NEW.export_material->'documents') doc
 WHERE doc->>'kind'='INVOICE' AND doc->>'sha256' ~ '^[a-f0-9]{64}$'
 AND EXISTS(SELECT 1 FROM finance.dossier_snapshot old
  WHERE (old.tenant_id,old.company_id)=(NEW.tenant_id,NEW.company_id)
  AND old.dossier_id<>NEW.dossier_id AND old.export_material IS NOT NULL
  AND old.export_material->'documents' @> jsonb_build_array(jsonb_build_object('kind','INVOICE','sha256',doc->>'sha256')))
 ORDER BY doc->>'id' LIMIT 1;
 IF NOT FOUND THEN RETURN NEW; END IF;
 SELECT COALESCE(array_agg(id ORDER BY id),ARRAY[]::uuid[]) INTO own_evidence FROM (
  SELECT DISTINCT (x.value#>>'{}')::uuid AS id
  FROM jsonb_array_elements(NEW.export_material->'fields') f
  CROSS JOIN LATERAL jsonb_array_elements(f->'evidence') x
  WHERE f->>'document'=hit->>'id'
  ORDER BY id LIMIT 64
 ) e;
 INSERT INTO finance.risk_signal(tenant_id,company_id,id,snapshot_id,code,severity,evidence_ids)
 VALUES(NEW.tenant_id,NEW.company_id,signal,NEW.id,'DUPLICATE_DOCUMENT_BYTES','WARNING',own_evidence);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(NEW.tenant_id,NEW.company_id,signal,actor,signal,signal,signal,'RISK_SIGNAL_CREATED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(NEW.tenant_id,NEW.company_id,signal,signal,signal,'RISK_SIGNAL_CREATED');
 RETURN NEW;
END $$;
ALTER FUNCTION finance.detect_sealed_document_reuse() OWNER TO finance_risk_writer;
REVOKE ALL ON FUNCTION finance.detect_sealed_document_reuse() FROM PUBLIC;
CREATE TRIGGER detect_sealed_document_reuse AFTER INSERT ON finance.dossier_snapshot
 FOR EACH ROW EXECUTE FUNCTION finance.detect_sealed_document_reuse();
