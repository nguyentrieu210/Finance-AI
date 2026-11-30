-- Private command composition, not a migration or HTTP handler.
-- Requires reviewed runtime authorization and shared event registry changes.
-- All hashes, session assurance and current binding must be server derived
-- after rechecking current identity, membership, policy and assignment.
-- Digital consent records intent ONLY. No CA call or signed receipt.
CREATE FUNCTION finance.signing_confirm_command_candidate(
 p_t uuid,p_c uuid,p_actor uuid,p_challenge uuid,p_command uuid,
 p_binding bytea,p_evidence bytea,p_auth_evidence bytea,p_authority bytea,
 p_assurance text,p_authenticated_at timestamptz,p_recorded_at timestamptz,
 p_explicit boolean
) RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE
 ch finance.signing_consent_challenge%ROWTYPE;
 receipt finance.signing_obligation_receipt%ROWTYPE;
 ev text; decision text; evidence bytea; already_consumed boolean;
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_actor IS NULL
 OR p_t IS DISTINCT FROM finance.scope_tenant()
 OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_actor IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_authority IS NULL OR octet_length(p_authority)<>32 THEN
  RAISE EXCEPTION 'missing authority evidence' USING ERRCODE='23514';
 END IF;
 SELECT * INTO ch FROM finance.signing_consent_challenge z
 WHERE (z.tenant_id,z.company_id,z.id)=(p_t,p_c,p_challenge);
 IF NOT FOUND OR ch.actor_id IS DISTINCT FROM p_actor
 OR ch.assignee_id IS DISTINCT FROM p_actor OR ch.command_id IS DISTINCT FROM p_command
 THEN RAISE EXCEPTION 'challenge mismatch' USING ERRCODE='23514'; END IF;
 -- Reuse the same envelope serialization lock as the consent/CA commands.
 PERFORM 1 FROM finance.signing_envelope e
 WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,ch.envelope_id) FOR UPDATE;
 SELECT EXISTS(SELECT 1 FROM finance.signing_consent_evidence z WHERE (z.tenant_id,z.company_id,z.challenge_id)=(p_t,p_c,p_challenge)) INTO already_consumed;
 IF ch.kind='APPROVAL' AND EXISTS(SELECT 1 FROM finance.signing_envelope e WHERE (e.tenant_id,e.company_id,e.id,e.owner_id)=(p_t,p_c,ch.envelope_id,p_actor)) THEN
  RAISE EXCEPTION 'self approval' USING ERRCODE='23514'; END IF;
 evidence:=finance.signing_consume_consent_candidate(p_t,p_c,p_actor,p_challenge,p_command,
   p_binding,p_evidence,p_auth_evidence,p_assurance,p_authenticated_at,p_recorded_at,p_explicit);
 CASE ch.kind
  WHEN 'APPROVAL' THEN ev:='SIGNING_APPROVAL_RECORDED'; decision:='APPROVED';
  WHEN 'ELECTRONIC_SIGNATURE' THEN
   -- An electronic signing receipt requires a verified final artifact/evidence
   -- bundle; this initial slice records explicit intent only.
   ev:='SIGNING_ELECTRONIC_INTENT_RECORDED'; decision:=NULL;
  WHEN 'DIGITAL_SIGNATURE' THEN ev:='SIGNING_DIGITAL_INTENT_RECORDED'; decision:=NULL;
  ELSE RAISE EXCEPTION 'unsupported obligation' USING ERRCODE='23514';
 END CASE;
 -- All effects share the existing audit/outbox, no second event store.
 -- On conflict, compare exact receipt data, not merely the command ID.
 IF EXISTS(SELECT 1 FROM finance.audit_event a WHERE
  (a.tenant_id,a.company_id,a.command_id,a.action)=(p_t,p_c,p_command,ev))
 THEN
  IF NOT EXISTS(SELECT 1 FROM finance.outbox b WHERE
   (b.tenant_id,b.company_id,b.command_id,b.event_type,b.resource_id)=(p_t,p_c,p_command,ev,ch.obligation_id))
  OR NOT EXISTS(SELECT 1 FROM finance.audit_event a WHERE
   (a.tenant_id,a.company_id,a.command_id,a.action,a.actor_id,a.resource_id,a.correlation_id)=
    (p_t,p_c,p_command,ev,p_actor,ch.obligation_id,ch.correlation_id))
  THEN RAISE EXCEPTION 'inconsistent event replay' USING ERRCODE='23514'; END IF;
  IF decision IS NOT NULL THEN
   SELECT * INTO receipt FROM finance.signing_obligation_receipt r WHERE
    (r.tenant_id,r.company_id,r.command_id)=(p_t,p_c,p_command);
   IF NOT FOUND OR (receipt.obligation_id,receipt.actor_id,receipt.evidence_digest,receipt.authority_digest,receipt.decision)
    IS DISTINCT FROM (ch.obligation_id,p_actor,evidence,p_authority,decision)
   THEN RAISE EXCEPTION 'receipt replay conflict' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN p_command;
 END IF;
 IF already_consumed THEN RAISE EXCEPTION 'consent consumed outside command' USING ERRCODE='23514'; END IF;
 -- Authority hash is separately tied to the immutable confirmation receipt.
 -- For intent-only actions it must be incorporated in the server-derived
 -- binding hash; the command does not accept a caller-provided grant.
 IF decision IS NOT NULL THEN
  INSERT INTO finance.signing_obligation_receipt(
   tenant_id,company_id,envelope_id,revision_id,obligation_id,id,kind,assignee_id,actor_id,
   decision,evidence_digest,authority_digest,command_id,correlation_id)
  VALUES(p_t,p_c,ch.envelope_id,ch.revision_id,ch.obligation_id,p_command,ch.kind,ch.assignee_id,p_actor,
   decision,evidence,p_authority,p_command,ch.correlation_id);
 END IF;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(p_t,p_c,p_command,p_actor,p_command,ch.correlation_id,ch.obligation_id,ev);
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(p_t,p_c,p_command,p_command,ch.obligation_id,ev);
 RETURN p_command;
END $$;
REVOKE ALL ON FUNCTION finance.signing_confirm_command_candidate(
 uuid,uuid,uuid,uuid,uuid,bytea,bytea,bytea,bytea,text,timestamptz,timestamptz,boolean
) FROM PUBLIC,finance_runtime;
