-- Private registry storage candidate. Apply only after signing storage candidate
-- in disposable tests; not registered in SQLx migrations. No runtime grants.
-- Number reservations are immutable and never reused, even after cancellation.
CREATE TABLE finance.signing_register (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 register_code text NOT NULL CHECK(register_code~'^[A-Z0-9_-]{1,32}$'),
 register_year integer NOT NULL CHECK(register_year BETWEEN 1900 AND 9999),
 unit_id uuid NOT NULL,policy_id uuid NOT NULL,
 next_serial bigint NOT NULL DEFAULT 1 CHECK(next_serial BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,register_code,register_year,unit_id),
 FOREIGN KEY(tenant_id,company_id) REFERENCES finance.company(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,policy_id) REFERENCES finance.policy_version(tenant_id,company_id,id)
);
CREATE TABLE finance.signing_number_reservation (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 register_id uuid NOT NULL,serial bigint NOT NULL CHECK(serial>0),
 envelope_id uuid NOT NULL,revision_id uuid NOT NULL,
 display_number text NOT NULL CHECK(octet_length(display_number) BETWEEN 1 AND 256),
 number_manifest_hash bytea NOT NULL CHECK(octet_length(number_manifest_hash)=32),
 actor_id uuid NOT NULL,command_id uuid NOT NULL,
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,register_id,serial),
 UNIQUE(tenant_id,company_id,register_id,display_number),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id),
 UNIQUE(tenant_id,company_id,command_id),
 UNIQUE(tenant_id,company_id,id,envelope_id,revision_id,number_manifest_hash),
 FOREIGN KEY(tenant_id,company_id,register_id) REFERENCES finance.signing_register(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id) REFERENCES finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
CREATE TABLE finance.signing_number_cancellation (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,reservation_id uuid NOT NULL,
 actor_id uuid NOT NULL,reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>''),
 cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,reservation_id),
 FOREIGN KEY(tenant_id,company_id,reservation_id) REFERENCES finance.signing_number_reservation(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
CREATE TABLE finance.signing_publication (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 envelope_id uuid NOT NULL,revision_id uuid NOT NULL,document_id uuid NOT NULL,
 artifact_version bigint NOT NULL,artifact_digest bytea NOT NULL,
 reservation_id uuid NOT NULL,number_manifest_hash bytea NOT NULL,
 recipients_manifest_hash bytea NOT NULL CHECK(octet_length(recipients_manifest_hash)=32),
 authority_digest bytea NOT NULL CHECK(octet_length(authority_digest)=32),
 validation_digest bytea NOT NULL CHECK(octet_length(validation_digest)=32),
 actor_id uuid NOT NULL,command_id uuid NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 effective_at timestamptz NOT NULL,expires_at timestamptz,
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,reservation_id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id),
 UNIQUE(tenant_id,company_id,command_id),
 FOREIGN KEY(tenant_id,company_id,reservation_id,envelope_id,revision_id,number_manifest_hash)
 REFERENCES finance.signing_number_reservation(tenant_id,company_id,id,envelope_id,revision_id,number_manifest_hash),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,artifact_version,artifact_digest)
 REFERENCES finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(expires_at IS NULL OR expires_at>effective_at)
);
-- A legal hold is append-only. Release is a separate authorized receipt.
CREATE TABLE finance.signing_legal_hold (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 envelope_id uuid NOT NULL,revision_id uuid NOT NULL,
 requested_by uuid NOT NULL,approved_by uuid NOT NULL,
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>''),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id) REFERENCES finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,requested_by) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,approved_by) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(requested_by<>approved_by)
);
CREATE TABLE finance.signing_hold_release (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,hold_id uuid NOT NULL,
 requested_by uuid NOT NULL,approved_by uuid NOT NULL,
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>''),
 released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,hold_id),
 FOREIGN KEY(tenant_id,company_id,hold_id) REFERENCES finance.signing_legal_hold(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,requested_by) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,approved_by) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(requested_by<>approved_by)
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['signing_register','signing_number_reservation','signing_number_cancellation','signing_publication','signing_legal_hold','signing_hold_release'] LOOP
  EXECUTE format('ALTER TABLE finance.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE finance.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON TABLE finance.%I FROM PUBLIC,finance_runtime',tbl);
  IF tbl<>'signing_register' THEN
   EXECUTE format('CREATE TRIGGER signing_immutable BEFORE UPDATE OR DELETE ON finance.%I FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation()',tbl);
  END IF;
 END LOOP;
END $$;
-- Initial numbering format is deliberately limited to register_code/year/serial.
-- A real policy-pinned format resolver and pre-seal workflow are still needed.
-- This primitive is a private candidate, not an exposed command.
CREATE FUNCTION finance.signing_reserve_number_candidate(
 p_t uuid,p_c uuid,p_a uuid,p_register uuid,p_id uuid,p_e uuid,p_r uuid,p_command uuid,p_hash bytea
) RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE reg finance.signing_register%ROWTYPE; prev finance.signing_number_reservation%ROWTYPE;
 n text; manifest bytea;
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_a IS NULL
 OR p_t IS DISTINCT FROM finance.scope_tenant() OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_a IS DISTINCT FROM finance.scope_actor() THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_hash IS NULL OR octet_length(p_hash)<>32 OR p_command IS NULL THEN RAISE EXCEPTION 'request binding' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.sign.number/'||p_t::text||'/'||p_c::text||'/'||p_command::text,0));
 SELECT * INTO prev FROM finance.signing_number_reservation z WHERE
 (z.tenant_id,z.company_id,z.command_id)=(p_t,p_c,p_command);
 IF FOUND THEN
  IF (prev.id,prev.register_id,prev.envelope_id,prev.revision_id,prev.actor_id,prev.request_hash)
   IS DISTINCT FROM (p_id,p_register,p_e,p_r,p_a,p_hash) THEN RAISE EXCEPTION 'replay conflict' USING ERRCODE='23514'; END IF;
  RETURN prev.id;
 END IF;
 PERFORM 1 FROM finance.signing_envelope e WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,p_e) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown envelope' USING ERRCODE='23514'; END IF;
 SELECT * INTO reg FROM finance.signing_register z WHERE (z.tenant_id,z.company_id,z.id)=(p_t,p_c,p_register) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown register' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.signing_envelope_revision z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.id,z.policy_id)=(p_t,p_c,p_e,p_r,reg.policy_id))
 THEN RAISE EXCEPTION 'policy mismatch' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_transaction z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id)=(p_t,p_c,p_e,p_r))
 THEN RAISE EXCEPTION 'number must be fixed before signing' USING ERRCODE='23514'; END IF;
 n:=reg.register_code||'/'||reg.register_year::text||'/'||reg.next_serial::text;
 manifest:=sha256(convert_to(jsonb_build_array(p_register,reg.next_serial,n,p_e,p_r,reg.policy_id)::text,'UTF8'));
 INSERT INTO finance.signing_number_reservation(tenant_id,company_id,id,register_id,serial,envelope_id,revision_id,display_number,number_manifest_hash,actor_id,command_id,request_hash)
 VALUES(p_t,p_c,p_id,p_register,reg.next_serial,p_e,p_r,n,manifest,p_a,p_command,p_hash);
 UPDATE finance.signing_register z SET next_serial=z.next_serial+1 WHERE (z.tenant_id,z.company_id,z.id)=(p_t,p_c,p_register);
 RETURN p_id;
END $$;
REVOKE ALL ON FUNCTION finance.signing_reserve_number_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bytea) FROM PUBLIC,finance_runtime;
-- No publication or purge command exposed until trusted evidence and audit
-- are wired. Reservation-to-publication FK alone is not proof of signature.
