DO $$
DECLARE
 ch finance.signing_consent_challenge%ROWTYPE;
 tx finance.signing_transaction%ROWTYPE;
 reviewer uuid:='00000000-0000-0000-0000-000000000054';
 digital_challenge uuid:='00000000-0000-0000-0000-000000000055';
 digital_cmd uuid:='00000000-0000-0000-0000-000000000056';
 ob finance.signing_obligation%ROWTYPE;
 approval uuid:='00000000-0000-0000-0000-000000000051';
 challenge uuid:='00000000-0000-0000-0000-000000000052';
 cmd uuid:='00000000-0000-0000-0000-000000000053';
 h bytea:=decode(repeat('ac',32),'hex');
 stamp timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO STRICT tx FROM finance.signing_transaction WHERE state='PREPARED';
 SELECT * INTO STRICT ob FROM finance.signing_obligation WHERE id=tx.obligation_id;
 INSERT INTO finance.signing_consent_challenge(tenant_id,company_id,envelope_id,revision_id,id,obligation_id,kind,assignee_id,actor_id,command_id,correlation_id,binding_hash,transaction_document_id,transaction_id,minimum_assurance,issued_at,expires_at)
 VALUES(tx.tenant_id,tx.company_id,tx.envelope_id,tx.revision_id,digital_challenge,tx.obligation_id,'DIGITAL_SIGNATURE',tx.assignee_id,tx.actor_id,digital_cmd,digital_cmd,h,tx.document_id,tx.id,'STEP_UP',stamp-interval '1 second',stamp+interval '1 minute');
 SELECT * INTO STRICT ch FROM finance.signing_consent_challenge WHERE id=digital_challenge;
 PERFORM set_config('finance.tenant_id',ch.tenant_id::text,true);
 PERFORM set_config('finance.company_id',ch.company_id::text,true);
 PERFORM set_config('finance.actor_id',ch.actor_id::text,true);
 -- Digital intent must never create a signed receipt or change CA state.
 PERFORM finance.signing_confirm_command_candidate(ch.tenant_id,ch.company_id,ch.actor_id,ch.id,ch.command_id,
 ch.binding_hash,h,h,h,'STEP_UP',stamp,stamp,true);
 IF EXISTS(SELECT 1 FROM finance.signing_obligation_receipt)
 OR NOT EXISTS(SELECT 1 FROM finance.signing_transaction WHERE id=ch.transaction_id AND state='PREPARED')
 THEN RAISE EXCEPTION 'digital intent changed signature state'; END IF;
 INSERT INTO finance.identity_subject VALUES(ch.tenant_id,reviewer);
 PERFORM set_config('finance.actor_id',reviewer::text,true);
 INSERT INTO finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,instance_id,activation_id,id,assignee_id,kind,gate,mandatory)
 VALUES(ob.tenant_id,ob.company_id,ob.envelope_id,ob.revision_id,ob.instance_id,ob.activation_id,approval,reviewer,'APPROVAL','HANDOFF',true);
 INSERT INTO finance.signing_consent_challenge(
 tenant_id,company_id,envelope_id,revision_id,id,obligation_id,kind,assignee_id,actor_id,command_id,correlation_id,binding_hash,minimum_assurance,issued_at,expires_at)
 VALUES(ch.tenant_id,ch.company_id,ch.envelope_id,ch.revision_id,challenge,approval,'APPROVAL',reviewer,reviewer,cmd,cmd,h,'AUTHENTICATED',stamp-interval '1 second',stamp+interval '1 minute');
 -- Inject an outbox ID collision to prove atomic rollback of consent, receipt and audit.
 INSERT INTO finance.outbox VALUES(ch.tenant_id,ch.company_id,cmd,ch.command_id,approval,'SIGNING_APPROVAL_RECORDED');
 BEGIN
  PERFORM finance.signing_confirm_command_candidate(ch.tenant_id,ch.company_id,reviewer,challenge,cmd,h,h,h,h,'AUTHENTICATED',stamp,stamp,true);
  RAISE EXCEPTION 'expected outbox failure';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM finance.signing_consent_evidence WHERE challenge_id=challenge)
 OR EXISTS(SELECT 1 FROM finance.signing_obligation_receipt WHERE obligation_id=approval)
 OR EXISTS(SELECT 1 FROM finance.audit_event WHERE command_id=cmd)
 THEN RAISE EXCEPTION 'atomic rollback failed'; END IF;
 DELETE FROM finance.outbox WHERE id=cmd;
 PERFORM finance.signing_confirm_command_candidate(ch.tenant_id,ch.company_id,reviewer,challenge,cmd,h,h,h,h,'AUTHENTICATED',stamp,stamp,true);
 PERFORM finance.signing_confirm_command_candidate(ch.tenant_id,ch.company_id,reviewer,challenge,cmd,h,h,h,h,'AUTHENTICATED',stamp,stamp,true);
 IF (SELECT count(*) FROM finance.signing_obligation_receipt WHERE obligation_id=approval AND decision='APPROVED')<>1
 OR (SELECT count(*) FROM finance.audit_event WHERE command_id=cmd)<>1
 OR (SELECT count(*) FROM finance.outbox WHERE command_id=cmd)<>1
 THEN RAISE EXCEPTION 'missing or duplicated receipt/events'; END IF;
 IF has_function_privilege('finance_runtime','finance.signing_confirm_command_candidate(uuid,uuid,uuid,uuid,uuid,bytea,bytea,bytea,bytea,text,timestamptz,timestamptz,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'unexpected command grant'; END IF;
 RAISE NOTICE 'PASS: digital intent not signed, atomic failure rollback, approval receipt/audit/outbox, replay and no runtime execute';
END $$;
