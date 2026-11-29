-- Avoid collision between the PL/pgSQL trigger OLD record and a SQL alias.
CREATE OR REPLACE FUNCTION finance.detect_sealed_document_reuse() RETURNS trigger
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
 AND EXISTS(SELECT 1 FROM finance.dossier_snapshot prior_snapshot
  WHERE (prior_snapshot.tenant_id,prior_snapshot.company_id)=(NEW.tenant_id,NEW.company_id)
  AND prior_snapshot.dossier_id<>NEW.dossier_id AND prior_snapshot.export_material IS NOT NULL
  AND prior_snapshot.export_material->'documents' @> jsonb_build_array(jsonb_build_object('kind','INVOICE','sha256',doc->>'sha256')))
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
