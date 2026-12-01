DO $$
DECLARE i finance.signing_workflow_instance%ROWTYPE; e finance.signing_envelope%ROWTYPE;
 a finance.signing_activation%ROWTYPE; o finance.signing_obligation%ROWTYPE;
 doc finance.signing_document%ROWTYPE;
 cmd uuid:=gen_random_uuid(); corr uuid:=gen_random_uuid(); extra uuid:=gen_random_uuid(); tx uuid:=gen_random_uuid();
 h bytea; original_bytes bigint; before_seq bigint;
BEGIN
 SELECT * INTO STRICT i FROM finance.signing_workflow_instance;
 SELECT * INTO STRICT e FROM finance.signing_envelope WHERE id=i.envelope_id;
 SELECT * INTO STRICT a FROM finance.signing_activation WHERE instance_id=i.id;
 SELECT * INTO STRICT o FROM finance.signing_obligation WHERE instance_id=i.id;
 SELECT * INTO STRICT doc FROM finance.signing_document WHERE envelope_id=i.envelope_id;
 SELECT sha256_digest,byte_count INTO STRICT h,original_bytes FROM finance.document_blob WHERE (tenant_id,company_id,id)=(doc.tenant_id,doc.company_id,doc.document_ref_id);
 PERFORM set_config('finance.tenant_id',i.tenant_id::text,true);
 PERFORM set_config('finance.company_id',i.company_id::text,true);
 PERFORM set_config('finance.actor_id',o.assignee_id::text,true);
 BEGIN
  PERFORM finance.signing_complete_candidate(i.tenant_id,i.company_id,o.assignee_id,i.envelope_id,i.revision_id,i.id,i.version,cmd,corr);
  RAISE EXCEPTION 'unfinished activation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- Fixture marks activation complete; the future graph runner owns this operation.
 UPDATE finance.signing_activation SET state='COMPLETED' WHERE id=a.id;
 SELECT sequence INTO STRICT before_seq FROM finance.audit_chain_head WHERE tenant_id=i.tenant_id;
 BEGIN
  PERFORM finance.signing_complete_candidate(i.tenant_id,i.company_id,o.assignee_id,i.envelope_id,i.revision_id,i.id,i.version,cmd,corr);
  PERFORM finance.signing_complete_candidate(i.tenant_id,i.company_id,o.assignee_id,i.envelope_id,i.revision_id,i.id,i.version,cmd,corr);
  IF (SELECT sequence FROM finance.audit_chain_head WHERE tenant_id=i.tenant_id)<>before_seq+1
   OR NOT EXISTS(SELECT 1 FROM finance.signing_workflow_instance z WHERE z.id=i.id AND z.state='COMPLETED' AND z.version=i.version+1)
  THEN RAISE EXCEPTION 'completion replay/chain failed'; END IF;
  RAISE EXCEPTION USING ERRCODE='P9001',MESSAGE='rollback success fixture';
 EXCEPTION WHEN SQLSTATE 'P9001' THEN NULL; END;
 INSERT INTO finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,instance_id,activation_id,id,assignee_id,kind,gate,mandatory)
 VALUES(i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id,a.id,extra,o.assignee_id,'DIGITAL_SIGNATURE','HANDOFF',true);
 BEGIN
  PERFORM finance.signing_complete_candidate(i.tenant_id,i.company_id,o.assignee_id,i.envelope_id,i.revision_id,i.id,i.version,cmd,corr);
  RAISE EXCEPTION 'missing mandatory signature accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- Even a transaction tied to another unresolved signing obligation must
 -- block closure; assert the specific reason rather than a generic failure.
 BEGIN
  INSERT INTO finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest,byte_count,object_key,object_version,manifest_digest)
  VALUES(i.tenant_id,i.company_id,i.envelope_id,i.revision_id,doc.id,1,sha256(convert_to('different PDF','UTF8')),original_bytes,'fixture/wrong','1',h);
  RAISE EXCEPTION 'wrong first artifact accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest,byte_count,object_key,object_version,manifest_digest)
 VALUES(i.tenant_id,i.company_id,i.envelope_id,i.revision_id,doc.id,1,h,original_bytes,'fixture/input','1',h);
 INSERT INTO finance.signing_artifact_head VALUES(i.tenant_id,i.company_id,i.envelope_id,i.revision_id,doc.id,1,h,1);
 INSERT INTO finance.signing_transaction(tenant_id,company_id,envelope_id,revision_id,document_id,id,obligation_id,assignee_id,actor_id,input_version,input_digest,signing_digest,certificate_fingerprint,provider_key,command_id,correlation_id,request_hash,fence,state,expires_at)
 VALUES(i.tenant_id,i.company_id,i.envelope_id,i.revision_id,doc.id,tx,extra,o.assignee_id,o.assignee_id,1,h,h,h,'fixture',tx,corr,h,1,'UNKNOWN',clock_timestamp()+interval '10 minutes');
 BEGIN
  PERFORM finance.signing_complete_candidate(i.tenant_id,i.company_id,o.assignee_id,i.envelope_id,i.revision_id,i.id,i.version,cmd,corr);
  RAISE EXCEPTION 'unknown transaction accepted';
 EXCEPTION WHEN check_violation THEN
  IF SQLERRM<>'unresolved signature' THEN RAISE; END IF;
 END;
 -- The enclosing real-schema test rolls back this synthetic case.
 RAISE NOTICE 'PASS real workflow completion: unfinished activation and missing mandatory signature rejected, closure, unknown CA guard and exact replay verified';
END $$;
