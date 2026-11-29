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
