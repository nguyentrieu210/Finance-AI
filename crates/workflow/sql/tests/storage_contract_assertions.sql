-- Run only as disposable fixture owner, not as the runtime role.
DO $$
DECLARE
 t uuid := '00000000-0000-0000-0000-000000000001';
 c uuid := '00000000-0000-0000-0000-000000000002';
 c2 uuid := '00000000-0000-0000-0000-000000000003';
 a uuid := '00000000-0000-0000-0000-000000000004';
 p uuid := '00000000-0000-0000-0000-000000000005';
 w uuid := '00000000-0000-0000-0000-000000000006';
 s uuid := '00000000-0000-0000-0000-000000000007';
 d uuid := '00000000-0000-0000-0000-000000000008';
 e uuid := '00000000-0000-0000-0000-000000000009';
 r uuid := '00000000-0000-0000-0000-000000000010';
 i uuid := '00000000-0000-0000-0000-000000000011';
 n uuid := '00000000-0000-0000-0000-000000000012';
 o uuid := '00000000-0000-0000-0000-000000000013';
 sd uuid := '00000000-0000-0000-0000-000000000014';
 x uuid := '00000000-0000-0000-0000-000000000015';
 x2 uuid := '00000000-0000-0000-0000-000000000016';
 h bytea := decode(repeat('ab',32),'hex');
 h2 bytea := decode(repeat('bc',32),'hex');
 deadline timestamptz := clock_timestamp()+interval '10 minutes';
BEGIN
 INSERT INTO finance.company VALUES(t,c),(t,c2);
 INSERT INTO finance.identity_subject VALUES(t,a);
 INSERT INTO finance.policy_version VALUES(t,c,p);
 INSERT INTO finance.workflow_version VALUES(t,c,w);
 INSERT INTO finance.dossier_snapshot VALUES(t,c,s);
 INSERT INTO finance.document_ref VALUES(t,c,d);
 INSERT INTO finance.signing_envelope(tenant_id,company_id,id,owner_id,title) VALUES(t,c,e,a,'Synthetic');
 INSERT INTO finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id,revision,dossier_snapshot_id,workflow_version_id,policy_id,business_hash,manifest_hash)
 VALUES(t,c,e,r,1,s,w,p,h,h);
 INSERT INTO finance.signing_workflow_instance(tenant_id,company_id,envelope_id,revision_id,id,state) VALUES(t,c,e,r,i,'IN_PROGRESS');
 INSERT INTO finance.signing_activation(tenant_id,company_id,envelope_id,revision_id,instance_id,id,node_id,branch_id,event_sequence,state)
 VALUES(t,c,e,r,i,n,'sign',n,1,'OPEN');
 INSERT INTO finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,instance_id,activation_id,id,assignee_id,kind,gate,mandatory)
 VALUES(t,c,e,r,i,n,o,a,'DIGITAL_SIGNATURE','HANDOFF',true);
 INSERT INTO finance.signing_document(tenant_id,company_id,envelope_id,revision_id,id,document_ref_id,ordinal,purpose,base_digest)
 VALUES(t,c,e,r,sd,d,1,'SIGN',h);
 INSERT INTO finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest,byte_count,object_key,object_version,manifest_digest)
 VALUES(t,c,e,r,sd,1,h,100,'synthetic/input','1',h);
 INSERT INTO finance.signing_artifact_head VALUES(t,c,e,r,sd,1,h,1);
 INSERT INTO finance.signing_transaction(tenant_id,company_id,envelope_id,revision_id,document_id,id,obligation_id,assignee_id,actor_id,input_version,input_digest,signing_digest,certificate_fingerprint,provider_key,command_id,correlation_id,request_hash,fence,state,expires_at)
 VALUES(t,c,e,r,sd,x,o,a,a,1,h,h,h,'synthetic',x,x,h,1,'UNKNOWN',clock_timestamp()+interval '1 hour');
 -- Even when a previous provider result is unknown, another active attempt
 -- with a different fence and command must be rejected by the unique index.
 BEGIN
  INSERT INTO finance.signing_transaction(tenant_id,company_id,envelope_id,revision_id,document_id,id,obligation_id,assignee_id,actor_id,input_version,input_digest,signing_digest,certificate_fingerprint,provider_key,command_id,correlation_id,request_hash,fence,state,expires_at)
  VALUES(t,c,e,r,sd,x2,o,a,a,1,h,h,h,'synthetic',x2,x2,h,2,'PREPARED',clock_timestamp()+interval '1 hour');
  RAISE EXCEPTION 'expected exclusive attempt violation';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
 -- Cross-company foreign keys cannot point into the original scope.
 BEGIN
  INSERT INTO finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id,revision,dossier_snapshot_id,workflow_version_id,policy_id,business_hash,manifest_hash)
  VALUES(t,c2,e,r,1,s,w,p,h,h);
  RAISE EXCEPTION 'expected scope violation';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 -- Artifact revision must point to exact predecessor bytes.
 BEGIN
  INSERT INTO finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest,previous_version,previous_digest,byte_count,object_key,object_version,manifest_digest)
  VALUES(t,c,e,r,sd,2,h,1,h2,120,'synthetic/output','2',h);
  RAISE EXCEPTION 'expected predecessor violation';
 EXCEPTION WHEN foreign_key_violation THEN NULL;
 END;
 BEGIN
  UPDATE finance.signing_artifact SET byte_count=101 WHERE tenant_id=t AND company_id=c AND envelope_id=e;
  RAISE EXCEPTION 'expected immutable artifact violation';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- An approval receipt cannot complete a digital signature obligation.
 BEGIN
  INSERT INTO finance.signing_obligation_receipt(tenant_id,company_id,envelope_id,revision_id,obligation_id,id,kind,assignee_id,actor_id,decision,evidence_digest,authority_digest,command_id,correlation_id)
  VALUES(t,c,e,r,o,x,'DIGITAL_SIGNATURE',a,a,'APPROVED',h,h,x,x);
  RAISE EXCEPTION 'expected method violation';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 IF has_table_privilege('finance_runtime','finance.signing_transaction','SELECT')
 OR has_table_privilege('finance_runtime','finance.signing_transaction','INSERT') THEN
  RAISE EXCEPTION 'unexpected runtime grants';
 END IF;
 IF (SELECT count(*) FROM pg_class z JOIN pg_namespace ns ON ns.oid=z.relnamespace
     WHERE ns.nspname='finance' AND z.relkind='r' AND z.relname LIKE 'signing_%'
     AND z.relrowsecurity AND z.relforcerowsecurity)<>11 THEN
  RAISE EXCEPTION 'missing forced RLS';
 END IF;
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',a::text,true);
 BEGIN
  PERFORM finance.signing_prepare_attempt_candidate(t,c,e,r,sd,o,a,x2,x2,x2,h,1,h,h,h,'synthetic',deadline);
  RAISE EXCEPTION 'expected unresolved attempt guard';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 -- Fixture marks an authoritative no-signature disposition directly; this
 -- is not an available application command.
 UPDATE finance.signing_transaction SET state='FAILED' WHERE tenant_id=t AND company_id=c AND id=x;
 IF finance.signing_prepare_attempt_candidate(t,c,e,r,sd,o,a,x2,x2,x2,h,1,h,h,h,'synthetic',deadline)<>x2 THEN RAISE EXCEPTION 'prepare failed'; END IF;
 IF finance.signing_prepare_attempt_candidate(t,c,e,r,sd,o,a,x2,x2,x2,h,1,h,h,h,'synthetic',deadline)<>x2 THEN RAISE EXCEPTION 'replay failed'; END IF;
 IF (SELECT fence FROM finance.signing_artifact_head WHERE tenant_id=t AND company_id=c AND document_id=sd)<>2 THEN RAISE EXCEPTION 'replay advanced fence'; END IF;
 BEGIN
  PERFORM finance.signing_prepare_attempt_candidate(t,c,e,r,sd,o,a,x2,x2,x2,h2,1,h,h,h,'synthetic',deadline);
  RAISE EXCEPTION 'expected conflicting replay guard';
 EXCEPTION WHEN check_violation THEN NULL;
 END;
 BEGIN
  PERFORM finance.signing_prepare_attempt_candidate(t,c2,e,r,sd,o,a,x2,x2,x2,h,1,h,h,h,'synthetic',deadline);
  RAISE EXCEPTION 'expected scope rejection';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 RAISE NOTICE 'PASS: prepare, unresolved guard, idempotent replay, single fence advance, conflicting replay, wrong scope';
 RAISE NOTICE 'PASS: exclusive attempt, scoped FK, exact predecessor, immutability, separate approval/signature, no runtime grants, forced RLS';
END $$;
