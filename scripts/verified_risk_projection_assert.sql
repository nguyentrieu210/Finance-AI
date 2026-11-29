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
DO $$
DECLARE f jsonb; n bigint; amt numeric; d date;
BEGIN
 f:='[{"document":"d1","path":"invoice.supplier","value":"Vendor A","verified":true,"evidence":["e1"]},{"document":"d1","path":"invoice.number","value":"A123","verified":true,"evidence":["e2"]},{"document":"d1","path":"invoice.total","value":"12345678901234567890.12345678","verified":true,"evidence":["e3"]},{"document":"d1","path":"invoice.currency","value":"VND","verified":true,"evidence":["e4"]},{"document":"d1","path":"invoice.date","value":"2026-11-29","verified":true,"evidence":["e5"]}]'::jsonb;
 SELECT count(*),min(amount),min(issued) INTO n,amt,d FROM finance.invoice_near_projection(f);
 IF n<>1 OR amt<>12345678901234567890.12345678 OR d<>date '2026-11-29' THEN RAISE EXCEPTION 'typed near-match projection invalid'; END IF;
 SELECT count(*) INTO n FROM finance.invoice_near_projection(f||'[{"document":"d1","path":"invoice.total","value":null,"verified":false,"evidence":[]}]'::jsonb);
 IF n<>0 THEN RAISE EXCEPTION 'ambiguous amount accepted'; END IF;
 SELECT count(*) INTO n FROM finance.invoice_near_projection(jsonb_set(f,'{4,value}','"2026-02-30"'));
 IF n<>0 THEN RAISE EXCEPTION 'impossible invoice date accepted'; END IF;
 SELECT count(*) INTO n FROM finance.invoice_near_projection(jsonb_set(f,'{2,value}','"1e10"'));
 IF n<>0 THEN RAISE EXCEPTION 'untyped amount accepted'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: exact confirmed invoice identity projection';
