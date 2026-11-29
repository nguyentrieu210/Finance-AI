-- Disposable synthetic capacity fixture only. Never run against staging or live.
BEGIN;
INSERT INTO finance.identity_subject(tenant_id,id,issuer,subject)
SELECT '00000000-0000-0000-0000-000000000001',md5('wave5-user-'||n)::uuid,
       'https://synthetic.invalid','wave5-user-'||n
FROM generate_series(1,50) n;
INSERT INTO finance.membership(tenant_id,company_id,actor_id,role)
SELECT '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
       md5('wave5-user-'||n)::uuid,'REQUESTER'
FROM generate_series(1,50) n;
INSERT INTO finance.dossier(tenant_id,company_id,id,owner_id,code,kind)
SELECT '00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',
       md5('wave5-dossier-'||n||'-'||i)::uuid,md5('wave5-user-'||n)::uuid,
       'W5-'||n||'-'||i,CASE i%3 WHEN 0 THEN 'PAYMENT' WHEN 1 THEN 'ADVANCE' ELSE 'SETTLEMENT' END
FROM generate_series(1,50) n CROSS JOIN generate_series(1,200) i;
-- Seed and count only capacity dossiers, not linked lifecycle dossiers in W5FLOW.
INSERT INTO finance.dossier_revision(tenant_id,company_id,dossier_id,id,owner_id,number)
SELECT tenant_id,company_id,id,md5('wave5-revision-'||id::text)::uuid,owner_id,0
FROM finance.dossier WHERE tenant_id='00000000-0000-0000-0000-000000000001' AND company_id='00000000-0000-0000-0000-00000000000a' AND code ~ '^W5-[0-9]+-[0-9]+$';
DO $$
BEGIN
 IF (SELECT count(*) FROM finance.dossier WHERE tenant_id='00000000-0000-0000-0000-000000000001' AND company_id='00000000-0000-0000-0000-00000000000a' AND code ~ '^W5-[0-9]+-[0-9]+$')<>10000
 OR (SELECT count(DISTINCT owner_id) FROM finance.dossier WHERE tenant_id='00000000-0000-0000-0000-000000000001' AND company_id='00000000-0000-0000-0000-00000000000a' AND code ~ '^W5-[0-9]+-[0-9]+$')<>50
 OR (SELECT count(*) FROM finance.dossier_revision r JOIN finance.dossier d
     ON (r.tenant_id,r.company_id,r.dossier_id)=(d.tenant_id,d.company_id,d.id)
     WHERE d.tenant_id='00000000-0000-0000-0000-000000000001' AND d.company_id='00000000-0000-0000-0000-00000000000a' AND d.code ~ '^W5-[0-9]+-[0-9]+$')<>10000
 THEN RAISE EXCEPTION 'capacity fixture inventory mismatch'; END IF;
END $$;
COMMIT;
ANALYZE finance.dossier;
ANALYZE finance.dossier_revision;
