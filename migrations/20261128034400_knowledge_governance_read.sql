-- Allow policy-governance users to read published source evidence within their
-- own company without requiring a separate dossier requester grant.
CREATE POLICY knowledge_governance_published_policy ON finance.policy_version FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND state='PUBLISHED'
 AND EXISTS(SELECT 1 FROM finance.membership m JOIN finance.identity_subject s ON (s.tenant_id,s.id)=(m.tenant_id,m.actor_id)
 WHERE (m.tenant_id,m.company_id,m.actor_id)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND m.role IN ('POLICY_ADMIN','FINANCE_APPROVER') AND m.active AND s.active
 AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE POLICY knowledge_governance_published_clause ON finance.policy_clause FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id)=(policy_clause.tenant_id,policy_clause.company_id,policy_clause.policy_id) AND p.state='PUBLISHED')
 AND EXISTS(SELECT 1 FROM finance.membership m JOIN finance.identity_subject s ON (s.tenant_id,s.id)=(m.tenant_id,m.actor_id)
 WHERE (m.tenant_id,m.company_id,m.actor_id)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND m.role IN ('POLICY_ADMIN','FINANCE_APPROVER') AND m.active AND s.active
 AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
