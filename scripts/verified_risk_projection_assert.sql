BEGIN;
DO $$
DECLARE fields jsonb; n bigint; key1 text; key2 text;
BEGIN
 fields:='[{"document":"d1","path":"invoice.number","value":"A123","verified":true,"evidence":["e1"]},{"document":"d1","path":"invoice.supplier","value":"Vendor A","verified":true,"evidence":["e2"]}]'::jsonb;
 SELECT count(*),min(identity_hash) INTO n,key1 FROM finance.invoice_identity_projection(fields);
 IF n<>1 OR length(key1)<>64 THEN RAISE EXCEPTION 'confirmed identity missing'; END IF;
 SELECT count(*),min(identity_hash) INTO n,key2 FROM finance.invoice_identity_projection(fields||'[{"document":"d1","path":"invoice.number","value":null,"verified":false,"evidence":[]}]'::jsonb);
 IF n<>0 THEN RAISE EXCEPTION 'ambiguous identity accepted'; END IF;
 SELECT count(*) INTO n FROM finance.invoice_identity_projection(fields||'[{"document":"d2","path":"invoice.number","value":"A123","verified":true,"evidence":["e3"]}]'::jsonb);
 IF n<>1 THEN RAISE EXCEPTION 'cross-document identity mixing'; END IF;
 SELECT min(identity_hash) INTO key2 FROM finance.invoice_identity_projection(fields);
 IF key1 IS DISTINCT FROM key2 THEN RAISE EXCEPTION 'identity not deterministic'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: exact confirmed invoice identity projection';
