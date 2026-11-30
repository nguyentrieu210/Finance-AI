DO $$
DECLARE
 r finance.signing_registry_binding%ROWTYPE;
 a uuid;
 checker uuid:='00000000-0000-0000-0000-000000000041';
 hold uuid:='00000000-0000-0000-0000-000000000042';
BEGIN
 SELECT * INTO STRICT r FROM finance.signing_registry_binding;
 SELECT owner_id INTO STRICT a FROM finance.signing_envelope
 WHERE (tenant_id,company_id,id)=(r.tenant_id,r.company_id,r.envelope_id);
 INSERT INTO finance.identity_subject VALUES(r.tenant_id,checker);
 BEGIN
  INSERT INTO finance.signing_legal_hold(tenant_id,company_id,id,envelope_id,revision_id,requested_by,approved_by,reason)
   VALUES(r.tenant_id,r.company_id,hold,r.envelope_id,r.revision_id,a,a,'synthetic hold');
  RAISE EXCEPTION 'self-approved hold accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO finance.signing_legal_hold(tenant_id,company_id,id,envelope_id,revision_id,requested_by,approved_by,reason)
 VALUES(r.tenant_id,r.company_id,hold,r.envelope_id,r.revision_id,a,checker,'synthetic hold');
 BEGIN
  DELETE FROM finance.signing_legal_hold WHERE id=hold;
  RAISE EXCEPTION 'immutable hold deleted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 INSERT INTO finance.signing_hold_release(tenant_id,company_id,hold_id,requested_by,approved_by,reason)
 VALUES(r.tenant_id,r.company_id,hold,a,checker,'synthetic release');
 BEGIN
  INSERT INTO finance.signing_hold_release(tenant_id,company_id,hold_id,requested_by,approved_by,reason)
  VALUES(r.tenant_id,r.company_id,hold,a,checker,'duplicate release');
  RAISE EXCEPTION 'duplicate release accepted';
 EXCEPTION WHEN unique_violation THEN NULL; END;
 IF has_table_privilege('finance_runtime','finance.signing_publication','INSERT')
 OR has_table_privilege('finance_runtime','finance.signing_legal_hold','DELETE')
 THEN RAISE EXCEPTION 'unexpected runtime grants'; END IF;
 RAISE NOTICE 'PASS: hold independent approval, immutable hold, single release and private publication storage';
END $$;
