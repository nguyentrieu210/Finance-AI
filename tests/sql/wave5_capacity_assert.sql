-- Prove exactly one persisted mutation per synthetic capacity user, despite replay.
DO $$
BEGIN
 IF (SELECT count(*) FROM finance.dossier d JOIN finance.identity_subject s
       ON (d.tenant_id,d.owner_id)=(s.tenant_id,s.id)
       WHERE s.subject LIKE 'wave5-user-%')<>10050
 OR (SELECT count(*) FROM finance.idempotency_record i
     JOIN finance.dossier d ON (i.tenant_id,i.company_id,i.result_id)=(d.tenant_id,d.company_id,d.id)
     JOIN finance.identity_subject s ON (d.tenant_id,d.owner_id)=(s.tenant_id,s.id)
     WHERE s.subject LIKE 'wave5-user-%' AND i.operation_id='prototype.createDossier')<>50
 OR EXISTS (
   SELECT 1 FROM finance.dossier d JOIN finance.identity_subject s
     ON (d.tenant_id,d.owner_id)=(s.tenant_id,s.id)
   WHERE s.subject LIKE 'wave5-user-%'
     AND (SELECT count(*) FROM finance.dossier d2
          WHERE (d2.tenant_id,d2.company_id,d2.owner_id)=(d.tenant_id,d.company_id,d.owner_id))<>201
 )
 OR EXISTS (
   SELECT 1 FROM finance.idempotency_record i
   JOIN finance.dossier d ON (i.tenant_id,i.company_id,i.result_id)=(d.tenant_id,d.company_id,d.id)
   JOIN finance.identity_subject s ON (d.tenant_id,d.owner_id)=(s.tenant_id,s.id)
   WHERE s.subject LIKE 'wave5-user-%' AND i.operation_id='prototype.createDossier'
   AND ((SELECT count(*) FROM finance.audit_event a WHERE (a.tenant_id,a.company_id,a.resource_id)=(d.tenant_id,d.company_id,d.id) AND a.action='DOSSIER_CREATED')<>1
     OR (SELECT count(*) FROM finance.outbox o WHERE (o.tenant_id,o.company_id,o.resource_id)=(d.tenant_id,d.company_id,d.id) AND o.event_type='DOSSIER_CREATED')<>1)
 )
 THEN RAISE EXCEPTION 'capacity mutation/replay/audit invariants failed'; END IF;
END $$;
SELECT 'PASS: 50 capacity users, exactly one creation/audit/outbox per replayed mutation';
