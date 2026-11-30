-- Run after storage_contract_assertions.sql on a disposable DB.
DO $$
DECLARE
 x finance.signing_transaction%ROWTYPE;
 ch uuid:='00000000-0000-0000-0000-000000000021';
 cmd uuid:='00000000-0000-0000-0000-000000000022';
 h bytea:=decode(repeat('aa',32),'hex');
 h2 bytea:=decode(repeat('bb',32),'hex');
 stamp timestamptz:=clock_timestamp();
BEGIN
 SELECT * INTO STRICT x FROM finance.signing_transaction WHERE state='PREPARED';
 PERFORM set_config('finance.tenant_id',x.tenant_id::text,true);
 PERFORM set_config('finance.company_id',x.company_id::text,true);
 PERFORM set_config('finance.actor_id',x.actor_id::text,true);
 INSERT INTO finance.signing_consent_challenge(
  tenant_id,company_id,envelope_id,revision_id,id,obligation_id,kind,assignee_id,actor_id,command_id,correlation_id,
  binding_hash,transaction_document_id,transaction_id,minimum_assurance,issued_at,expires_at)
 VALUES(x.tenant_id,x.company_id,x.envelope_id,x.revision_id,ch,x.obligation_id,'DIGITAL_SIGNATURE',x.assignee_id,x.actor_id,cmd,cmd,
 h,x.document_id,x.id,'STEP_UP',stamp-interval '1 second',stamp+interval '1 minute');
 BEGIN
  PERFORM finance.signing_consume_consent_candidate(x.tenant_id,x.company_id,x.actor_id,ch,cmd,h,h,h2,'AUTHENTICATED',stamp,stamp,true);
  RAISE EXCEPTION 'expected step-up failure';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  PERFORM finance.signing_consume_consent_candidate(x.tenant_id,x.company_id,x.actor_id,ch,cmd,h,h,h2,'STEP_UP',stamp,stamp,false);
  RAISE EXCEPTION 'expected explicit consent failure';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  PERFORM finance.signing_consume_consent_candidate(x.tenant_id,x.company_id,x.actor_id,ch,cmd,h2,h,h2,'STEP_UP',stamp,stamp,true);
  RAISE EXCEPTION 'expected changed binding failure';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 IF finance.signing_consume_consent_candidate(x.tenant_id,x.company_id,x.actor_id,ch,cmd,h,h,h2,'STEP_UP',stamp,stamp,true)<>h
 THEN RAISE EXCEPTION 'expected consent'; END IF;
 IF finance.signing_consume_consent_candidate(x.tenant_id,x.company_id,x.actor_id,ch,cmd,h,h,h2,'STEP_UP',stamp,stamp,true)<>h
 THEN RAISE EXCEPTION 'expected idempotent replay'; END IF;
 BEGIN
  PERFORM finance.signing_consume_consent_candidate(x.tenant_id,x.company_id,x.actor_id,ch,cmd,h,h2,h2,'STEP_UP',stamp,stamp,true);
  RAISE EXCEPTION 'expected conflicting replay';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 IF (SELECT count(*) FROM finance.signing_consent_evidence)<>1
 OR EXISTS(SELECT 1 FROM finance.signing_obligation_receipt)
 OR NOT EXISTS(SELECT 1 FROM finance.signing_transaction WHERE id=x.id AND state='PREPARED')
 THEN RAISE EXCEPTION 'consent altered signature obligation or duplicated receipt'; END IF;
 IF has_function_privilege('finance_runtime','finance.signing_consume_consent_candidate(uuid,uuid,uuid,uuid,uuid,bytea,bytea,bytea,text,timestamptz,timestamptz,boolean)','EXECUTE')
 THEN RAISE EXCEPTION 'unexpected consent execute grant'; END IF;
 RAISE NOTICE 'PASS: explicit consent, step-up, binding, exact replay, conflicting replay, no signed receipt, no runtime execute';
END $$;
