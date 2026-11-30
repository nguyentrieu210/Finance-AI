DO $$
DECLARE
 e finance.signing_envelope_revision%ROWTYPE;
 b uuid:='00000000-0000-0000-0000-000000000031';
 n uuid:='00000000-0000-0000-0000-000000000032';
 c uuid:='00000000-0000-0000-0000-000000000033';
 n2 uuid:='00000000-0000-0000-0000-000000000034';
 r2 uuid:='00000000-0000-0000-0000-000000000035';
 h bytea:=decode(repeat('ab',32),'hex');
 a uuid;
BEGIN
 SELECT * INTO STRICT e FROM finance.signing_envelope_revision;
 SELECT owner_id INTO STRICT a FROM finance.signing_envelope WHERE id=e.envelope_id;
 PERFORM set_config('finance.tenant_id',e.tenant_id::text,true);
 PERFORM set_config('finance.company_id',e.company_id::text,true);
 PERFORM set_config('finance.actor_id',a::text,true);
 INSERT INTO finance.signing_registry_book(tenant_id,company_id,id,book_code,calendar_year) VALUES(e.tenant_id,e.company_id,b,'TEST',2026);
 BEGIN
  PERFORM finance.signing_reserve_number_candidate(e.tenant_id,e.company_id,a,b,e.envelope_id,1,n,c);
  RAISE EXCEPTION 'sealed revision accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF finance.signing_reserve_number_candidate(e.tenant_id,e.company_id,a,b,e.envelope_id,2,n,c)<>1 THEN RAISE EXCEPTION 'wrong number'; END IF;
 IF finance.signing_reserve_number_candidate(e.tenant_id,e.company_id,a,b,e.envelope_id,2,n,c)<>1 THEN RAISE EXCEPTION 'wrong replay'; END IF;
 BEGIN
  PERFORM finance.signing_reserve_number_candidate(e.tenant_id,e.company_id,a,b,e.envelope_id,2,n2,n2);
  RAISE EXCEPTION 'duplicate allocation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  INSERT INTO finance.signing_registry_binding VALUES(e.tenant_id,e.company_id,e.envelope_id,e.id,n,h);
  RAISE EXCEPTION 'incorrect revision accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id,revision,dossier_snapshot_id,workflow_version_id,policy_id,business_hash,manifest_hash)
 VALUES(e.tenant_id,e.company_id,e.envelope_id,r2,2,e.dossier_snapshot_id,e.workflow_version_id,e.policy_id,h,h);
 INSERT INTO finance.signing_registry_binding VALUES(e.tenant_id,e.company_id,e.envelope_id,r2,n,h);
 BEGIN
  INSERT INTO finance.signing_registry_void(tenant_id,company_id,number_id,actor_id,reason) VALUES(e.tenant_id,e.company_id,n,a,'test');
  RAISE EXCEPTION 'bound number voided';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF finance.signing_reserve_number_candidate(e.tenant_id,e.company_id,a,b,e.envelope_id,3,n2,n2)<>2 THEN RAISE EXCEPTION 'counter advanced on replay'; END IF;
 INSERT INTO finance.signing_registry_void(tenant_id,company_id,number_id,actor_id,reason) VALUES(e.tenant_id,e.company_id,n2,a,'test cancellation');
 BEGIN
  PERFORM finance.signing_reserve_number_candidate(e.tenant_id,e.company_id,a,b,e.envelope_id,3,c,n);
  RAISE EXCEPTION 'voided number reallocated';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT next_number FROM finance.signing_registry_book WHERE id=b)<>3 THEN RAISE EXCEPTION 'incorrect next number'; END IF;
 IF has_function_privilege('finance_runtime','finance.signing_reserve_number_candidate(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid)','EXECUTE') THEN RAISE EXCEPTION 'unexpected grant'; END IF;
 RAISE NOTICE 'PASS: pre-seal allocation, idempotent replay, exact revision binding, bound/void guards and no runtime grant';
END $$;
