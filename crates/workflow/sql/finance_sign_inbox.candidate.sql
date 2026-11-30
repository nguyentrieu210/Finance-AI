-- Proposed scoped read boundary; not registered, no execute grant to runtime.
-- A non-login reader owns only this projection. The API must authenticate
-- and lock current roles before calling it; GUCs alone are not authentication.
CREATE ROLE finance_signing_reader_candidate NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA finance TO finance_signing_reader_candidate;
GRANT SELECT ON finance.tenant,finance.company,finance.identity_subject,finance.membership TO finance_signing_reader_candidate;
CREATE POLICY signing_reader_tenant ON finance.tenant FOR SELECT TO finance_signing_reader_candidate USING(id=finance.scope_tenant());
CREATE POLICY signing_reader_company ON finance.company FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND id=finance.scope_company());
CREATE POLICY signing_reader_identity ON finance.identity_subject FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND id=finance.scope_actor());
CREATE POLICY signing_reader_membership ON finance.membership FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor());
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['signing_envelope','signing_envelope_revision','signing_workflow_instance','signing_activation','signing_obligation','signing_obligation_receipt','signing_transaction'] LOOP
  EXECUTE format('GRANT SELECT ON finance.%I TO finance_signing_reader_candidate',tbl);
  EXECUTE format('CREATE POLICY signing_reader_scope ON finance.%I FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())',tbl);
 END LOOP;
END $$;
-- Direct assignee only; no delegation, external signer, or permission
-- escalation. Return minimal task metadata, not document bytes or storage keys.
CREATE FUNCTION finance.signing_inbox_candidate(t uuid,c uuid,a uuid,after_e uuid,after_r uuid,after_o uuid,n integer)
RETURNS TABLE(envelope_id uuid,revision_id uuid,obligation_id uuid,title text,kind text,task_state text,due_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT e.id,r.id,o.id,e.title,o.kind,
 CASE WHEN EXISTS(SELECT 1 FROM finance.signing_transaction x WHERE
 (x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.obligation_id)=(t,c,e.id,r.id,o.id)
 AND x.state IN ('UNKNOWN','SIGNATURE_RECEIVED','VALIDATING')) THEN 'RECONCILIATION_REQUIRED'
 WHEN EXISTS(SELECT 1 FROM finance.signing_transaction x WHERE
 (x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.obligation_id)=(t,c,e.id,r.id,o.id)
 AND x.state IN ('PREPARED','AUTHORIZATION_REQUIRED','SUBMITTED','PENDING')) THEN 'SIGNING_PENDING'
 WHEN ac.due_at<=statement_timestamp() THEN 'OVERDUE'
 WHEN i.state='BLOCKED' OR ac.state='BLOCKED' THEN 'BLOCKED'
 ELSE 'AWAITING_ACTION' END,
 ac.due_at
 FROM finance.signing_obligation o
 JOIN finance.signing_activation ac ON (ac.tenant_id,ac.company_id,ac.envelope_id,ac.revision_id,ac.instance_id,ac.id)=
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id,o.activation_id)
 JOIN finance.signing_workflow_instance i ON (i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id)=
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id)
 JOIN finance.signing_envelope_revision r ON (r.tenant_id,r.company_id,r.envelope_id,r.id)=(o.tenant_id,o.company_id,o.envelope_id,o.revision_id)
 JOIN finance.signing_envelope e ON (e.tenant_id,e.company_id,e.id)=(r.tenant_id,r.company_id,r.envelope_id)
 WHERE (t,c,a)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND (o.tenant_id,o.company_id,o.assignee_id)=(t,c,a)
 AND i.state IN ('IN_PROGRESS','BLOCKED') AND ac.state IN ('OPEN','CLAIMED','BLOCKED')
 AND (e.id,r.id,o.id)>(after_e,after_r,after_o)
 AND n BETWEEN 1 AND 100
 AND EXISTS(SELECT 1 FROM finance.tenant z WHERE z.id=t AND z.active)
 AND EXISTS(SELECT 1 FROM finance.company z WHERE (z.tenant_id,z.id)=(t,c) AND z.active)
 AND EXISTS(SELECT 1 FROM finance.identity_subject z WHERE (z.tenant_id,z.id)=(t,a) AND z.active)
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())
 AND (o.kind<>'APPROVAL' OR (m.role='FINANCE_APPROVER' AND e.owner_id<>a)))
 AND NOT EXISTS(SELECT 1 FROM finance.signing_obligation_receipt b WHERE
 (b.tenant_id,b.company_id,b.envelope_id,b.revision_id,b.obligation_id)=(t,c,e.id,r.id,o.id))
 ORDER BY e.id,r.id,o.id LIMIT CASE WHEN n BETWEEN 1 AND 100 THEN n ELSE 0 END
$$;
ALTER FUNCTION finance.signing_inbox_candidate(uuid,uuid,uuid,uuid,uuid,uuid,integer) OWNER TO finance_signing_reader_candidate;
REVOKE ALL ON FUNCTION finance.signing_inbox_candidate(uuid,uuid,uuid,uuid,uuid,uuid,integer) FROM PUBLIC,finance_runtime;
