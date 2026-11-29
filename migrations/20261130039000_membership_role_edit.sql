-- Versioned role replacement for existing company members. No self-elevation.
CREATE FUNCTION finance.membership_update(t uuid,c uuid,a uuid,target uuid,expected bigint,roles text[])
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE current_version bigint; next_version bigint; role_name text; ts timestamptz;
BEGIN
 IF target IS NULL OR target=a OR expected IS NULL OR expected NOT BETWEEN 0 AND 9007199254740990
 OR NOT coalesce(finance.membership_admin_allowed(t,c,a),false)
 THEN RAISE EXCEPTION 'membership update forbidden' USING ERRCODE='42501'; END IF;
 IF roles IS NULL OR cardinality(roles) NOT BETWEEN 1 AND 6
 OR (SELECT count(DISTINCT x) FROM unnest(roles) x)<>cardinality(roles)
 OR EXISTS(SELECT 1 FROM unnest(roles) x WHERE x IS NULL OR x NOT IN ('ORG_ADMIN','REQUESTER','ACCOUNTANT','AUDITOR','FINANCE_APPROVER','POLICY_ADMIN'))
 THEN RAISE EXCEPTION 'invalid roles' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.membership/v1/'||t::text||'/'||c::text||'/'||target::text,0));
 PERFORM 1 FROM finance.membership WHERE tenant_id=t AND company_id=c AND actor_id=target ORDER BY role FOR UPDATE;
 SELECT max(version) INTO current_version FROM finance.membership WHERE tenant_id=t AND company_id=c AND actor_id=target;
 IF current_version IS DISTINCT FROM expected OR NOT EXISTS(SELECT 1 FROM finance.identity_subject WHERE tenant_id=t AND id=target AND active)
 OR NOT EXISTS(SELECT 1 FROM finance.company WHERE tenant_id=t AND id=c AND active)
 THEN RAISE EXCEPTION 'stale or unavailable member' USING ERRCODE='23514'; END IF;
 IF NOT coalesce(finance.membership_admin_allowed(t,c,a),false)
 THEN RAISE EXCEPTION 'membership update forbidden' USING ERRCODE='42501'; END IF;
 next_version:=expected+1; ts:=clock_timestamp();
 -- Preserve validity for retained grants; selected inactive/expired grants are explicitly reactivated.
 UPDATE finance.membership m SET
  active=m.role=ANY(roles),
  valid_from=CASE WHEN m.role=ANY(roles) AND (NOT m.active OR m.valid_from>ts OR (m.valid_until IS NOT NULL AND m.valid_until<=ts)) THEN ts ELSE m.valid_from END,
  valid_until=CASE WHEN m.role=ANY(roles) THEN CASE WHEN m.active AND m.valid_from<=ts AND (m.valid_until IS NULL OR m.valid_until>ts) THEN m.valid_until ELSE NULL END ELSE m.valid_until END,
  version=next_version
 WHERE m.tenant_id=t AND m.company_id=c AND m.actor_id=target;
 FOREACH role_name IN ARRAY roles LOOP
  INSERT INTO finance.membership(tenant_id,company_id,actor_id,role,active,valid_from,version)
  VALUES(t,c,target,role_name,true,ts,next_version)
  ON CONFLICT (tenant_id,company_id,actor_id,role) DO NOTHING;
 END LOOP;
 RETURN next_version;
END $$;
ALTER FUNCTION finance.membership_update(uuid,uuid,uuid,uuid,bigint,text[]) OWNER TO finance_membership_writer;
REVOKE ALL ON FUNCTION finance.membership_update(uuid,uuid,uuid,uuid,bigint,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.membership_update(uuid,uuid,uuid,uuid,bigint,text[]) TO finance_runtime;

-- Historical rows remain in the database, but must not appear as effective grants.
CREATE OR REPLACE FUNCTION finance.runtime_memberships(t uuid,c uuid,a uuid,after_id uuid,only_id uuid,n integer)
RETURNS TABLE(id uuid,subject_id uuid,company_id uuid,roles text[],active boolean,version bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF after_id IS NULL OR n IS NULL OR n NOT BETWEEN 1 AND 100 OR NOT coalesce(finance.membership_admin_allowed(t,c,a),false)
 THEN RAISE EXCEPTION 'membership read forbidden or invalid' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT m.actor_id,m.actor_id,m.company_id,
 coalesce(array_agg(m.role ORDER BY m.role) FILTER (WHERE m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())),ARRAY[]::text[]),
 bool_or(m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())),max(m.version)
 FROM finance.membership m WHERE m.tenant_id=t AND m.company_id=c AND m.actor_id>after_id AND (only_id IS NULL OR m.actor_id=only_id)
 GROUP BY m.actor_id,m.company_id ORDER BY m.actor_id LIMIT n;
END $$;
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.idempotency_record'::regclass AND conname='idempotency_record_operation_id_check';
 EXECUTE 'ALTER TABLE finance.idempotency_record DROP CONSTRAINT idempotency_record_operation_id_check';
 EXECUTE format('ALTER TABLE finance.idempotency_record ADD CONSTRAINT idempotency_record_operation_id_check CHECK ((%s) OR operation_id=%L)',expr,'membership.update');
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'MEMBERSHIP_UPDATED');
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.outbox'::regclass AND conname='outbox_event_type_check';
 EXECUTE 'ALTER TABLE finance.outbox DROP CONSTRAINT outbox_event_type_check';
 EXECUTE format('ALTER TABLE finance.outbox ADD CONSTRAINT outbox_event_type_check CHECK ((%s) OR event_type=%L)',expr,'MEMBERSHIP_UPDATED');
END $$;
ALTER TABLE finance.idempotency_record ADD COLUMN membership_update_result_id uuid GENERATED ALWAYS AS
 (CASE WHEN operation_id='membership.update' THEN result_id ELSE NULL END) STORED,
 ADD FOREIGN KEY(tenant_id,membership_update_result_id) REFERENCES finance.identity_subject(tenant_id,id);
-- Preserve the existing per-operation receipt rule; membership edits also need
-- immutable replay payloads rather than a projection of later role changes.
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.idempotency_record'::regclass AND conname='dossier_change_receipt_required';
 EXECUTE 'ALTER TABLE finance.idempotency_record DROP CONSTRAINT dossier_change_receipt_required';
 EXECUTE format('ALTER TABLE finance.idempotency_record ADD CONSTRAINT dossier_change_receipt_required CHECK (CASE WHEN operation_id=%L THEN result_payload IS NOT NULL AND jsonb_typeof(result_payload)=%L ELSE (%s) END)','membership.update','object',expr);
END $$;
