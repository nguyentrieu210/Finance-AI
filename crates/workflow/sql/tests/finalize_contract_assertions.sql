-- Synthetic provider results only: this exercises DB atomicity, not PAdES.
DO $$
DECLARE
 x finance.signing_transaction%ROWTYPE;
 ch finance.signing_consent_challenge%ROWTYPE;
 worker uuid:='00000000-0000-0000-0000-000000000061';
 obs uuid:='00000000-0000-0000-0000-000000000062';
 cmd uuid:='00000000-0000-0000-0000-000000000063';
 h bytea:=decode(repeat('de',32),'hex');
 h2 bytea:=decode(repeat('ef',32),'hex');
 disposition text;
BEGIN
 SELECT * INTO STRICT x FROM finance.signing_transaction WHERE state='PREPARED';
 SELECT * INTO STRICT ch FROM finance.signing_consent_challenge WHERE transaction_id=x.id;
 INSERT INTO finance.identity_subject VALUES(x.tenant_id,worker);
 PERFORM set_config('finance.tenant_id',x.tenant_id::text,true);
 PERFORM set_config('finance.company_id',x.company_id::text,true);
 PERFORM set_config('finance.actor_id',worker::text,true);
 -- Simulate the separately verified provider/worker transition.
 UPDATE finance.signing_transaction SET state='VALIDATING',provider_request_id='fixture-request',version=version+1 WHERE id=x.id RETURNING * INTO x;
 BEGIN
  PERFORM finance.signing_finalize_candidate(x.tenant_id,x.company_id,worker,x.envelope_id,x.revision_id,x.document_id,x.id,cmd,obs,ch.id,x.version,x.fence,x.request_hash,h,200,'fixture/output','2',h2,h2,h2);
  RAISE EXCEPTION 'missing provider observation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO finance.signing_provider_observation(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id,id,external_event_key,payload_digest,authentication_digest)
 VALUES(x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.document_id,x.id,obs,'fixture-event',h,h2);
 -- Deliberate rollback permits exercising the stale-result path and then
 -- the success path with the same otherwise-identical synthetic fixture.
 BEGIN
  UPDATE finance.signing_artifact_head SET fence=fence+1 WHERE document_id=x.document_id;
  disposition:=finance.signing_finalize_candidate(x.tenant_id,x.company_id,worker,x.envelope_id,x.revision_id,x.document_id,x.id,cmd,obs,ch.id,x.version,x.fence,x.request_hash,h,200,'fixture/output','2',h2,h2,h2);
  IF disposition<>'RECONCILIATION_REQUIRED' OR EXISTS(SELECT 1 FROM finance.signing_obligation_receipt WHERE obligation_id=x.obligation_id)
  OR NOT EXISTS(SELECT 1 FROM finance.signing_finalization f WHERE f.transaction_id=x.id AND f.disposition='RECONCILIATION_REQUIRED')
  OR NOT EXISTS(SELECT 1 FROM finance.signing_artifact_head WHERE document_id=x.document_id AND artifact_version=x.input_version)
  THEN RAISE EXCEPTION 'stale result changed head or receipt'; END IF;
  RAISE EXCEPTION USING ERRCODE='P9001',MESSAGE='rollback stale fixture';
 EXCEPTION WHEN SQLSTATE 'P9001' THEN NULL; END;
 -- Inject outbox failure; artifact, head, receipt and transaction must all roll back.
 INSERT INTO finance.outbox VALUES(x.tenant_id,x.company_id,cmd,x.command_id,x.obligation_id,'SIGNING_ARTIFACT_VERIFIED');
 BEGIN
  PERFORM finance.signing_finalize_candidate(x.tenant_id,x.company_id,worker,x.envelope_id,x.revision_id,x.document_id,x.id,cmd,obs,ch.id,x.version,x.fence,x.request_hash,h,200,'fixture/output','2',h2,h2,h2);
  RAISE EXCEPTION 'expected outbox collision';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM finance.signing_finalization WHERE transaction_id=x.id)
 OR EXISTS(SELECT 1 FROM finance.signing_obligation_receipt WHERE obligation_id=x.obligation_id)
 OR EXISTS(SELECT 1 FROM finance.signing_artifact WHERE document_id=x.document_id AND version=x.input_version+1)
 OR NOT EXISTS(SELECT 1 FROM finance.signing_transaction WHERE id=x.id AND state='VALIDATING')
 OR NOT EXISTS(SELECT 1 FROM finance.signing_artifact_head WHERE document_id=x.document_id AND artifact_version=x.input_version)
 THEN RAISE EXCEPTION 'finalize rollback failed'; END IF;
 DELETE FROM finance.outbox WHERE id=cmd;
 disposition:=finance.signing_finalize_candidate(x.tenant_id,x.company_id,worker,x.envelope_id,x.revision_id,x.document_id,x.id,cmd,obs,ch.id,x.version,x.fence,x.request_hash,h,200,'fixture/output','2',h2,h2,h2);
 IF disposition<>'COMMITTED' THEN RAISE EXCEPTION 'expected commit'; END IF;
 disposition:=finance.signing_finalize_candidate(x.tenant_id,x.company_id,worker,x.envelope_id,x.revision_id,x.document_id,x.id,cmd,obs,ch.id,x.version,x.fence,x.request_hash,h,200,'fixture/output','2',h2,h2,h2);
 IF disposition<>'COMMITTED' THEN RAISE EXCEPTION 'expected replay'; END IF;
 BEGIN
  PERFORM finance.signing_finalize_candidate(x.tenant_id,x.company_id,worker,x.envelope_id,x.revision_id,x.document_id,x.id,cmd,obs,ch.id,x.version,x.fence,x.request_hash,h,201,'fixture/output','2',h2,h2,h2);
  RAISE EXCEPTION 'expected replay conflict';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT count(*) FROM finance.signing_finalization WHERE transaction_id=x.id)<>1
 OR (SELECT count(*) FROM finance.signing_obligation_receipt WHERE obligation_id=x.obligation_id AND decision='SIGNED')<>1
 OR NOT EXISTS(SELECT 1 FROM finance.signing_artifact_head WHERE document_id=x.document_id AND artifact_version=x.input_version+1 AND artifact_digest=h)
 OR NOT EXISTS(SELECT 1 FROM finance.signing_transaction WHERE id=x.id AND state='SUCCEEDED')
 OR (SELECT count(*) FROM finance.audit_event WHERE command_id=cmd)<>1
 OR (SELECT count(*) FROM finance.outbox WHERE command_id=cmd)<>1
 THEN RAISE EXCEPTION 'incorrect finalization'; END IF;
 IF has_function_privilege('finance_runtime','finance.signing_finalize_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,bigint,bytea,bytea,bigint,text,text,bytea,bytea,bytea)','EXECUTE')
 THEN RAISE EXCEPTION 'unexpected execute grant'; END IF;
 RAISE NOTICE 'PASS: provider observation required, stale fence evidence only, atomic rollback, artifact CAS, signed receipt, replay and no runtime execute';
END $$;
