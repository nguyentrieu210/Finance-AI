DO $$
DECLARE t record; n integer;
BEGIN
 SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace
 WHERE s.nspname='finance' AND c.relkind='r' AND c.relname LIKE 'signing_%';
 IF n<>21 THEN RAISE EXCEPTION 'expected 21 signing tables, got %',n; END IF;
 FOR t IN SELECT c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c
 JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='finance' AND c.relkind='r' AND c.relname LIKE 'signing_%'
 LOOP
  IF NOT t.relrowsecurity OR NOT t.relforcerowsecurity OR has_table_privilege('finance_runtime',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  THEN RAISE EXCEPTION 'unexpected signing table permissions: %',t.relname; END IF;
 END LOOP;
 FOR t IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
 WHERE s.nspname='finance' AND p.proname LIKE 'signing_%_candidate'
 LOOP
  IF has_function_privilege('finance_runtime',t.oid,'EXECUTE') IS DISTINCT FROM (t.proname='signing_inbox_candidate')
  THEN RAISE EXCEPTION 'unexpected execute: %',t.proname; END IF;
 END LOOP;
 RAISE NOTICE 'PASS registered foundation: 21 tables, forced RLS, runtime can execute only the signing inbox';
END $$;
