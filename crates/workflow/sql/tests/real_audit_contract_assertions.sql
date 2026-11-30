-- Real baseline chain and outbox, synthetic records only. The enclosing test
-- transaction rolls back the event allowlist and all command effects.
DO $$
DECLARE e finance.signing_envelope%ROWTYPE; r finance.signing_envelope_revision%ROWTYPE;
 reviewer uuid:=gen_random_uuid(); inst uuid:=gen_random_uuid(); ac uuid:=gen_random_uuid(); ob uuid:=gen_random_uuid();
 ch uuid:=gen_random_uuid(); cmd uuid:=gen_random_uuid(); coll uuid:=gen_random_uuid(); ev finance.audit_event%ROWTYPE;
 h bytea:=sha256(convert_to('synthetic evidence','UTF8')); stamp timestamptz:=clock_timestamp(); initial_seq bigint; final_seq bigint;
BEGIN
 SELECT * INTO STRICT e FROM finance.signing_envelope;
 SELECT * INTO STRICT r FROM finance.signing_envelope_revision;
 INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject) VALUES(e.tenant_id,reviewer,'https://synthetic.invalid','real-audit-reviewer');
 INSERT INTO finance.membership(tenant_id,company_id,actor_id,role) VALUES(e.tenant_id,e.company_id,reviewer,'FINANCE_APPROVER');
 INSERT INTO finance.signing_workflow_instance(tenant_id,company_id,envelope_id,revision_id,id,state)
 VALUES(e.tenant_id,e.company_id,e.id,r.id,inst,'IN_PROGRESS');
 INSERT INTO finance.signing_activation(tenant_id,company_id,envelope_id,revision_id,instance_id,id,node_id,branch_id,event_sequence,state)
 VALUES(e.tenant_id,e.company_id,e.id,r.id,inst,ac,'approval',ac,1,'OPEN');
 INSERT INTO finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,instance_id,activation_id,id,assignee_id,kind,gate,mandatory)
 VALUES(e.tenant_id,e.company_id,e.id,r.id,inst,ac,ob,reviewer,'APPROVAL','HANDOFF',true);
 INSERT INTO finance.signing_consent_challenge(tenant_id,company_id,envelope_id,revision_id,id,obligation_id,kind,assignee_id,actor_id,command_id,correlation_id,binding_hash,minimum_assurance,issued_at,expires_at)
 VALUES(e.tenant_id,e.company_id,e.id,r.id,ch,ob,'APPROVAL',reviewer,reviewer,cmd,cmd,h,'AUTHENTICATED',stamp-interval '1 second',stamp+interval '1 minute');
 PERFORM set_config('finance.tenant_id',e.tenant_id::text,true);
 PERFORM set_config('finance.company_id',e.company_id::text,true);
 PERFORM set_config('finance.actor_id',reviewer::text,true);
 -- Existing event remains valid, unknown event remains invalid.
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(e.tenant_id,e.company_id,coll,reviewer,coll,coll,ob,'ORG_UNIT_CREATED');
 BEGIN
  INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
  VALUES(e.tenant_id,e.company_id,gen_random_uuid(),reviewer,gen_random_uuid(),cmd,ob,'UNREGISTERED_SIGNING_EVENT');
  RAISE EXCEPTION 'unknown event accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 SELECT sequence INTO STRICT initial_seq FROM finance.audit_chain_head WHERE tenant_id=e.tenant_id;
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(e.tenant_id,e.company_id,cmd,coll,ob,'SIGNING_APPROVAL_RECORDED');
 BEGIN
  PERFORM finance.signing_confirm_command_candidate(e.tenant_id,e.company_id,reviewer,ch,cmd,h,h,h,h,'AUTHENTICATED',stamp,stamp,true);
  RAISE EXCEPTION 'expected outbox collision';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF EXISTS(SELECT 1 FROM finance.signing_consent_evidence WHERE challenge_id=ch)
 OR EXISTS(SELECT 1 FROM finance.signing_obligation_receipt WHERE obligation_id=ob)
 OR EXISTS(SELECT 1 FROM finance.audit_event WHERE command_id=cmd)
 OR (SELECT sequence FROM finance.audit_chain_head WHERE tenant_id=e.tenant_id)<>initial_seq
 THEN RAISE EXCEPTION 'actual chain rollback failed'; END IF;
 DELETE FROM finance.outbox WHERE id=cmd;
 PERFORM finance.signing_confirm_command_candidate(e.tenant_id,e.company_id,reviewer,ch,cmd,h,h,h,h,'AUTHENTICATED',stamp,stamp,true);
 PERFORM finance.signing_confirm_command_candidate(e.tenant_id,e.company_id,reviewer,ch,cmd,h,h,h,h,'AUTHENTICATED',stamp,stamp,true);
 SELECT * INTO STRICT ev FROM finance.audit_event WHERE command_id=cmd AND action='SIGNING_APPROVAL_RECORDED';
 SELECT sequence INTO STRICT final_seq FROM finance.audit_chain_head WHERE tenant_id=e.tenant_id;
 IF final_seq<>initial_seq+1 OR ev.sequence<>final_seq
 OR ev.digest<>finance.audit_digest_v1(ev.previous_digest,ev.tenant_id,ev.company_id,ev.id,ev.actor_id,ev.command_id,ev.correlation_id,ev.resource_id,ev.sequence,ev.occurred_at,ev.action)
 OR ev.previous_digest<>(SELECT digest FROM finance.audit_event WHERE id=coll)
 OR ev.digest<>(SELECT digest FROM finance.audit_chain_head WHERE tenant_id=e.tenant_id)
 OR (SELECT count(*) FROM finance.signing_obligation_receipt WHERE obligation_id=ob AND decision='APPROVED')<>1
 OR (SELECT count(*) FROM finance.outbox WHERE command_id=cmd AND event_type='SIGNING_APPROVAL_RECORDED')<>1
 THEN RAISE EXCEPTION 'real audit chain or receipt mismatch'; END IF;
 RAISE NOTICE 'PASS real audit: original allowlist preserved, unknown event rejected, chain rollback and digest, one approval receipt/outbox after replay';
END $$;
