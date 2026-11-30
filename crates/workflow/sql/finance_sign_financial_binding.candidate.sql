-- Finance-only initial slice. This file targets the actual Finance baseline
-- (not the minimal mock schema). Do not register without integration approval.
-- Tenant/company FKs alone do not prevent mixing two dossiers in one company.
-- The authorized command must lock/recheck current facts and permission too.
CREATE FUNCTION finance.signing_guard_financial_revision_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM finance.dossier_snapshot s
  JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id)=(s.tenant_id,s.company_id,s.dossier_id)
  JOIN finance.dossier_revision r ON (r.tenant_id,r.company_id,r.dossier_id,r.id)=(s.tenant_id,s.company_id,s.dossier_id,s.revision_id)
  JOIN finance.policy_version p ON (p.tenant_id,p.company_id,p.id)=(s.tenant_id,s.company_id,s.policy_id)
  JOIN finance.workflow_version w ON (w.tenant_id,w.company_id,w.policy_id)=(s.tenant_id,s.company_id,s.policy_id)
  WHERE (s.tenant_id,s.company_id,s.id,s.policy_id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_snapshot_id,NEW.policy_id)
  AND w.id=NEW.workflow_version_id AND w.state='PUBLISHED' AND p.state='PUBLISHED'
  AND d.revision=r.number AND s.canonical_manifest_hash=NEW.business_hash
 ) THEN RAISE EXCEPTION 'invalid financial snapshot or workflow binding' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER signing_financial_revision_guard BEFORE INSERT ON finance.signing_envelope_revision
 FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_financial_revision_candidate();

CREATE FUNCTION finance.signing_guard_financial_document_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM finance.signing_envelope_revision er
  JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.id)=(er.tenant_id,er.company_id,er.dossier_snapshot_id)
  JOIN finance.document_ref d ON (d.tenant_id,d.company_id,d.dossier_id,d.revision_id)=(s.tenant_id,s.company_id,s.dossier_id,s.revision_id)
  JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(d.tenant_id,d.company_id,d.id)
  WHERE (er.tenant_id,er.company_id,er.envelope_id,er.id)=(NEW.tenant_id,NEW.company_id,NEW.envelope_id,NEW.revision_id)
  AND d.id=NEW.document_ref_id AND b.scan_state='CLEAN'
 ) THEN RAISE EXCEPTION 'document outside financial snapshot revision or not clean' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER signing_financial_document_guard BEFORE INSERT ON finance.signing_document
 FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_financial_document_candidate();
REVOKE ALL ON FUNCTION finance.signing_guard_financial_revision_candidate(),finance.signing_guard_financial_document_candidate() FROM PUBLIC,finance_runtime;
