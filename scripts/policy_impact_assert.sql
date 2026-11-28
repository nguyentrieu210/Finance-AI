-- E16: real PostgreSQL synthetic inventory and negative authorization probes.
BEGIN;
DO $$
DECLARE
 t uuid:='00000000-0000-0000-0000-000000000001';
 c uuid:='00000000-0000-0000-0000-00000000000a';
 other_c uuid:='00000000-0000-0000-0000-00000000000b';
 a uuid:='00000000-0000-0000-0000-0000000003f1';
 requester uuid:='00000000-0000-0000-0000-0000000003e9';
 p uuid:='00000000-0000-0000-0000-000000002100';
 checked_d uuid:='00000000-0000-0000-0000-000000002120';
 fresh_d uuid:=gen_random_uuid(); fresh_r uuid:=gen_random_uuid();
 other_d uuid:=gen_random_uuid(); other_r uuid:=gen_random_uuid();
BEGIN
 INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind)
 VALUES(t,c,fresh_d,requester,'IMPACT-FRESH','PAYMENT'),
 (t,other_c,other_d,requester,'IMPACT-OTHER','PAYMENT');
 INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
 VALUES(t,c,fresh_d,fresh_r,requester,0),(t,other_c,other_d,other_r,requester,0);
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',a::text,true);
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_policy_impact(t,c,a,p,'00000000-0000-0000-0000-000000000000'::uuid,101) x
   WHERE x.dossier_id=fresh_d AND x.revision_id=fresh_r AND x.binding='UNBOUND_KIND')
 OR NOT EXISTS(SELECT 1 FROM finance.runtime_policy_impact(t,c,a,p,'00000000-0000-0000-0000-000000000000'::uuid,101) x
   WHERE x.dossier_id=checked_d AND x.binding='CHECKED')
 OR EXISTS(SELECT 1 FROM finance.runtime_policy_impact(t,c,a,p,'00000000-0000-0000-0000-000000000000'::uuid,101) x WHERE x.dossier_id=other_d)
 OR (SELECT count(*) FROM finance.runtime_policy_impact(t,c,a,p,'00000000-0000-0000-0000-000000000000'::uuid,1))<>1
 THEN RAISE EXCEPTION 'impact inventory scope, binding or limit invariant failed'; END IF;
 BEGIN
  PERFORM finance.runtime_policy_impact(t,other_c,a,p,'00000000-0000-0000-0000-000000000000'::uuid,50);
  RAISE EXCEPTION 'cross company impact accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('finance.actor_id',requester::text,true);
 BEGIN
  PERFORM finance.runtime_policy_impact(t,c,requester,p,'00000000-0000-0000-0000-000000000000'::uuid,50);
  RAISE EXCEPTION 'requester impact accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
SELECT 'PASS: impact scope, checked/unbound distinction, pagination and denied requester';
