-- Synthetic rows in the disposable real-schema database only.
DO $$
DECLARE
 t uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); a uuid:=gen_random_uuid(); checker uuid:=gen_random_uuid();
 p uuid:=gen_random_uuid(); p2 uuid:=gen_random_uuid(); w uuid:=gen_random_uuid(); w2 uuid:=gen_random_uuid();
 d uuid:=gen_random_uuid(); d2 uuid:=gen_random_uuid(); r uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid();
 s uuid:=gen_random_uuid(); e uuid:=gen_random_uuid(); er uuid:=gen_random_uuid();
 doc uuid:=gen_random_uuid(); doc2 uuid:=gen_random_uuid(); doc3 uuid:=gen_random_uuid();
 h bytea:=decode(repeat('ab',32),'hex'); h2 bytea:=decode(repeat('cd',32),'hex');
 payload bytea:=convert_to('%PDF-1.4 synthetic finance sign test','UTF8');
 item record;
BEGIN
 INSERT INTO finance.tenant(id,code) VALUES(t,'SYN-SIGN-BIND');
 INSERT INTO finance.company(tenant_id,id,code,name) VALUES(t,c,'SYN-SIGN','Synthetic');
 INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject) VALUES(t,a,'https://synthetic.invalid','maker'),(t,checker,'https://synthetic.invalid','checker');
 INSERT INTO finance.policy_version(tenant_id,company_id,id,dossier_kind,author_id,checker_id,state,effective_from,effective_until,source_digest,published_at)
 VALUES(t,c,p,'PAYMENT',a,checker,'PUBLISHED',current_date-1,current_date+1,h,clock_timestamp()),
 (t,c,p2,'PAYMENT',a,checker,'PUBLISHED',current_date-1,current_date+1,h2,clock_timestamp());
 INSERT INTO finance.workflow_version(tenant_id,company_id,id,policy_id,name,version,state,definition,author_id,checker_id,published_at,workflow_id)
 VALUES(t,c,w,p,'SYN-SIGN-1',1,'PUBLISHED','{}',a,checker,clock_timestamp(),w),
 (t,c,w2,p2,'SYN-SIGN-2',1,'PUBLISHED','{}',a,checker,clock_timestamp(),w2);
 INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind) VALUES(t,c,d,a,'SYN-SIGN-D1','PAYMENT'),(t,c,d2,a,'SYN-SIGN-D2','PAYMENT');
 INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number) VALUES(t,c,d,r,a,0),(t,c,d2,r2,a,0);
 INSERT INTO finance.dossier_snapshot(tenant_id,company_id,id,dossier_id,revision_id,policy_id,input_hash,canonical_manifest_hash)
 VALUES(t,c,s,d,r,p,h,h2);
 INSERT INTO finance.signing_envelope(tenant_id,company_id,id,owner_id,title) VALUES(t,c,e,a,'Synthetic');
 BEGIN
  INSERT INTO finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id,revision,dossier_snapshot_id,workflow_version_id,policy_id,business_hash,manifest_hash)
  VALUES(t,c,e,er,1,s,w2,p,h2,h);
  RAISE EXCEPTION 'wrong workflow accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id,revision,dossier_snapshot_id,workflow_version_id,policy_id,business_hash,manifest_hash)
  VALUES(t,c,e,er,1,s,w,p,h,h);
  RAISE EXCEPTION 'wrong snapshot hash accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id,revision,dossier_snapshot_id,workflow_version_id,policy_id,business_hash,manifest_hash)
 VALUES(t,c,e,er,1,s,w,p,h2,h);
 FOR item IN SELECT * FROM (VALUES(doc,d,r,true),(doc2,d2,r2,true),(doc3,d,r,false)) v(id,dossier,revision,clean)
 LOOP
  INSERT INTO finance.upload_intent(tenant_id,company_id,id,dossier_id,revision_id,actor_id,filename,declared_bytes,declared_sha256,declared_mime,state,generation,document_kind)
  VALUES(t,c,item.id,item.dossier,item.revision,a,'synthetic.pdf',octet_length(payload),sha256(payload),'application/pdf','FINALIZED',1,'TEMPLATE_SOURCE');
  INSERT INTO finance.upload_grant(tenant_id,company_id,intent_id,generation,staging_key,issued_at,expires_at)
  VALUES(t,c,item.id,1,'staging/'||item.id::text||'/1',statement_timestamp(),statement_timestamp()+interval '5 minutes');
  IF item.clean THEN
   INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes,scan_state,scan_engine,scan_engine_digest,scanned_at)
   VALUES(t,c,item.id,1,octet_length(payload),sha256(payload),'application/pdf',payload,'CLEAN','CLAMAV',h,clock_timestamp());
  ELSE
   INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes)
   VALUES(t,c,item.id,1,octet_length(payload),sha256(payload),'application/pdf',payload);
  END IF;
  INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id) VALUES(t,c,item.id,item.dossier,item.revision);
 END LOOP;
 INSERT INTO finance.signing_document(tenant_id,company_id,envelope_id,revision_id,id,document_ref_id,ordinal,purpose,base_digest)
 VALUES(t,c,e,er,gen_random_uuid(),doc,1,'SIGN',sha256(payload));
 BEGIN
  INSERT INTO finance.signing_document(tenant_id,company_id,envelope_id,revision_id,id,document_ref_id,ordinal,purpose,base_digest)
  VALUES(t,c,e,er,gen_random_uuid(),doc2,2,'SIGN',sha256(payload));
  RAISE EXCEPTION 'cross-dossier document accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO finance.signing_document(tenant_id,company_id,envelope_id,revision_id,id,document_ref_id,ordinal,purpose,base_digest)
  VALUES(t,c,e,er,gen_random_uuid(),doc3,3,'SIGN',sha256(payload));
  RAISE EXCEPTION 'quarantined document accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 RAISE NOTICE 'PASS real financial binding: exact snapshot, policy/workflow, clean document in same dossier/revision, reject cross-dossier and quarantined input';
END $$;
