-- SIGN-074/075: private pre-seal number allocation candidate, not a migration.
-- The existing authority/command/audit boundary must be wired before use.
CREATE TABLE finance.signing_registry_book (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 book_code text NOT NULL CHECK(book_code~'^[A-Z0-9_-]{1,32}$'),
 calendar_year integer NOT NULL CHECK(calendar_year BETWEEN 2000 AND 9999),
 next_number bigint NOT NULL DEFAULT 1 CHECK(next_number BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,book_code,calendar_year),
 FOREIGN KEY(tenant_id,company_id) REFERENCES finance.company(tenant_id,id)
);
-- Reservation precedes sealing. It pins the prospective revision ordinal,
-- rather than creating a fake sealed revision or changing an existing PDF.
CREATE TABLE finance.signing_registry_number (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,book_id uuid NOT NULL,
 id uuid NOT NULL,envelope_id uuid NOT NULL,revision_number bigint NOT NULL CHECK(revision_number>0),
 serial bigint NOT NULL CHECK(serial>0),command_id uuid NOT NULL,actor_id uuid NOT NULL,
 allocated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,book_id,serial),
 UNIQUE(tenant_id,company_id,command_id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_number),
 UNIQUE(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,company_id,book_id) REFERENCES finance.signing_registry_book(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id) REFERENCES finance.signing_envelope(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
CREATE TABLE finance.signing_registry_void (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,number_id uuid NOT NULL,
 actor_id uuid NOT NULL,reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>''),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,number_id),
 FOREIGN KEY(tenant_id,company_id,number_id) REFERENCES finance.signing_registry_number(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
-- Explicit binding to a sealed revision: trusted seal command verifies
-- rendered numbering and exact manifest, never modifies a sealed PDF.
CREATE TABLE finance.signing_registry_binding (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,envelope_id uuid NOT NULL,revision_id uuid NOT NULL,
 number_id uuid NOT NULL,number_manifest_hash bytea NOT NULL CHECK(octet_length(number_manifest_hash)=32),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id),
 UNIQUE(tenant_id,company_id,number_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,number_id) REFERENCES finance.signing_registry_number(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id) REFERENCES finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id)
);
CREATE FUNCTION finance.signing_reserve_number_candidate(
 p_t uuid,p_c uuid,p_actor uuid,p_book uuid,p_envelope uuid,p_revision bigint,p_id uuid,p_command uuid
) RETURNS bigint LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE old finance.signing_registry_number%ROWTYPE; seq bigint;
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_actor IS NULL
 OR p_t IS DISTINCT FROM finance.scope_tenant() OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_actor IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_book IS NULL OR p_envelope IS NULL OR p_revision IS NULL OR p_revision<=0 OR p_id IS NULL OR p_command IS NULL
 THEN RAISE EXCEPTION 'missing number binding' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.signing.registry/'||p_t::text||'/'||p_c::text||'/'||p_command::text,0));
 SELECT * INTO old FROM finance.signing_registry_number n WHERE (n.tenant_id,n.company_id,n.command_id)=(p_t,p_c,p_command);
 IF FOUND THEN
  IF (old.book_id,old.envelope_id,old.revision_number,old.id,old.actor_id)
    IS DISTINCT FROM (p_book,p_envelope,p_revision,p_id,p_actor)
  THEN RAISE EXCEPTION 'number replay conflict' USING ERRCODE='23514'; END IF;
  RETURN old.serial;
 END IF;
 PERFORM 1 FROM finance.signing_envelope e WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,p_envelope) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'envelope unavailable' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_envelope_revision r
  WHERE (r.tenant_id,r.company_id,r.envelope_id,r.revision)=(p_t,p_c,p_envelope,p_revision))
 THEN RAISE EXCEPTION 'revision already sealed' USING ERRCODE='23514'; END IF;
 IF p_revision IS DISTINCT FROM (SELECT coalesce(max(r.revision),0)+1 FROM finance.signing_envelope_revision r
  WHERE (r.tenant_id,r.company_id,r.envelope_id)=(p_t,p_c,p_envelope))
 THEN RAISE EXCEPTION 'not next revision' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_registry_number n
  WHERE (n.tenant_id,n.company_id,n.envelope_id,n.revision_number)=(p_t,p_c,p_envelope,p_revision))
 THEN RAISE EXCEPTION 'revision number already allocated' USING ERRCODE='23514'; END IF;
 UPDATE finance.signing_registry_book b SET next_number=b.next_number+1
  WHERE (b.tenant_id,b.company_id,b.id)=(p_t,p_c,p_book) RETURNING b.next_number-1 INTO seq;
 IF NOT FOUND THEN RAISE EXCEPTION 'book unavailable' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.signing_registry_number(tenant_id,company_id,book_id,id,envelope_id,revision_number,serial,command_id,actor_id)
 VALUES(p_t,p_c,p_book,p_id,p_envelope,p_revision,seq,p_command,p_actor);
 RETURN seq;
END $$;
REVOKE ALL ON FUNCTION finance.signing_reserve_number_candidate(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid) FROM PUBLIC,finance_runtime;
CREATE FUNCTION finance.signing_guard_number_binding_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM finance.signing_registry_number n
 WHERE (n.tenant_id,n.company_id,n.envelope_id,n.id)=(NEW.tenant_id,NEW.company_id,NEW.envelope_id,NEW.number_id)
 FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(
 SELECT 1 FROM finance.signing_registry_number n JOIN finance.signing_envelope_revision r
 ON (r.tenant_id,r.company_id,r.envelope_id,r.revision)=(n.tenant_id,n.company_id,n.envelope_id,n.revision_number)
 WHERE (n.tenant_id,n.company_id,n.envelope_id,n.id,r.id)=(NEW.tenant_id,NEW.company_id,NEW.envelope_id,NEW.number_id,NEW.revision_id)
 ) OR EXISTS(SELECT 1 FROM finance.signing_registry_void v WHERE (v.tenant_id,v.company_id,v.number_id)=(NEW.tenant_id,NEW.company_id,NEW.number_id))
 THEN RAISE EXCEPTION 'invalid number binding' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION finance.signing_guard_number_void_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM finance.signing_registry_number n WHERE (n.tenant_id,n.company_id,n.id)=(NEW.tenant_id,NEW.company_id,NEW.number_id) FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM finance.signing_registry_binding b WHERE (b.tenant_id,b.company_id,b.number_id)=(NEW.tenant_id,NEW.company_id,NEW.number_id))
 THEN RAISE EXCEPTION 'bound numbers cannot be voided by this command' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER registry_binding_guard BEFORE INSERT ON finance.signing_registry_binding FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_number_binding_candidate();
CREATE TRIGGER registry_void_guard BEFORE INSERT ON finance.signing_registry_void FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_number_void_candidate();
REVOKE ALL ON FUNCTION finance.signing_guard_number_binding_candidate(),finance.signing_guard_number_void_candidate() FROM PUBLIC,finance_runtime;
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['signing_registry_book','signing_registry_number','signing_registry_void','signing_registry_binding'] LOOP
  EXECUTE format('ALTER TABLE finance.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE finance.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON TABLE finance.%I FROM PUBLIC,finance_runtime',tbl);
 END LOOP;
 FOREACH tbl IN ARRAY ARRAY['signing_registry_number','signing_registry_void','signing_registry_binding'] LOOP
  EXECUTE format('CREATE TRIGGER signing_immutable BEFORE UPDATE OR DELETE ON finance.%I FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation()',tbl);
 END LOOP;
END $$;
