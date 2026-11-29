-- Disposable migrated database, after API and export worker integration.
-- Verify the stored snapshot and members cannot be rewritten, even by the
-- migration test owner; ordinary runtime/worker roles must lack those grants.
BEGIN;
DO $$
DECLARE s uuid; m uuid; before_snapshot jsonb; before_members jsonb;
        role_name text; table_name text;
BEGIN
 SELECT id,to_jsonb(ds) INTO STRICT s,before_snapshot
 FROM finance.dossier_snapshot ds
 WHERE dossier_id='00000000-0000-0000-0000-000000001800';
 SELECT jsonb_agg(to_jsonb(sm) ORDER BY id) INTO before_members
 FROM finance.snapshot_member sm WHERE snapshot_id=s;
 IF before_members IS NULL OR NOT EXISTS(
  SELECT 1 FROM finance.package p WHERE p.snapshot_id=s AND p.state='READY'
    AND p.manifest_hash IS NOT NULL
 ) THEN RAISE EXCEPTION 'export has no sealed snapshot/member receipt'; END IF;
 IF EXISTS (
   SELECT 1 FROM unnest(ARRAY['CHECK_RUN','POLICY','FORM','TEMPLATE','RESERVATION']) AS k(kind)
   WHERE NOT EXISTS(SELECT 1 FROM finance.snapshot_member sm
                    WHERE sm.snapshot_id=s AND sm.kind=k.kind AND octet_length(sm.digest)=32)
 ) THEN RAISE EXCEPTION 'missing sealed snapshot provenance'; END IF;
 SELECT id INTO m FROM finance.snapshot_member WHERE snapshot_id=s ORDER BY id LIMIT 1;
 BEGIN
  UPDATE finance.dossier_snapshot SET input_hash=decode(repeat('ff',32),'hex') WHERE id=s;
  RAISE EXCEPTION 'snapshot hash mutation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM finance.dossier_snapshot WHERE id=s;
  RAISE EXCEPTION 'snapshot deletion accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  UPDATE finance.snapshot_member SET digest=decode(repeat('ff',32),'hex') WHERE snapshot_id=s AND id=m;
  RAISE EXCEPTION 'snapshot member mutation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  DELETE FROM finance.snapshot_member WHERE snapshot_id=s AND id=m;
  RAISE EXCEPTION 'snapshot member deletion accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 IF (SELECT to_jsonb(ds) FROM finance.dossier_snapshot ds WHERE id=s) IS DISTINCT FROM before_snapshot
 OR (SELECT jsonb_agg(to_jsonb(sm) ORDER BY id) FROM finance.snapshot_member sm WHERE snapshot_id=s) IS DISTINCT FROM before_members
 THEN RAISE EXCEPTION 'sealed snapshot changed'; END IF;
 FOREACH role_name IN ARRAY ARRAY['finance_runtime','finance_job_worker'] LOOP
  FOREACH table_name IN ARRAY ARRAY['dossier_snapshot','snapshot_member'] LOOP
   IF has_table_privilege(role_name,'finance.'||table_name,'UPDATE')
   OR has_table_privilege(role_name,'finance.'||table_name,'DELETE')
   OR has_table_privilege(role_name,'finance.'||table_name,'INSERT')
   THEN RAISE EXCEPTION 'direct snapshot mutation privilege % %',role_name,table_name; END IF;
  END LOOP;
 END LOOP;
END $$;
ROLLBACK;
SELECT 'PASS: sealed export snapshot provenance and immutable snapshot/member rows';
