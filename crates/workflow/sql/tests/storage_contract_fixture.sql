-- Disposable synthetic schema for candidate DDL checks, NOT the Finance database.
CREATE SCHEMA finance;
CREATE ROLE finance_runtime NOLOGIN;
CREATE TABLE finance.company(tenant_id uuid,id uuid,PRIMARY KEY(tenant_id,id));
CREATE TABLE finance.identity_subject(tenant_id uuid,id uuid,PRIMARY KEY(tenant_id,id));
CREATE TABLE finance.policy_version(tenant_id uuid,company_id uuid,id uuid,PRIMARY KEY(tenant_id,company_id,id));
CREATE TABLE finance.workflow_version(tenant_id uuid,company_id uuid,id uuid,PRIMARY KEY(tenant_id,company_id,id));
CREATE TABLE finance.dossier_snapshot(tenant_id uuid,company_id uuid,id uuid,PRIMARY KEY(tenant_id,company_id,id));
CREATE TABLE finance.document_ref(tenant_id uuid,company_id uuid,id uuid,PRIMARY KEY(tenant_id,company_id,id));
CREATE FUNCTION finance.reject_synthetic_document_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'immutable' USING ERRCODE='23514'; END $$;
CREATE FUNCTION finance.scope_tenant() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('finance.tenant_id',true),'')::uuid $$;
CREATE FUNCTION finance.scope_company() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('finance.company_id',true),'')::uuid $$;
CREATE FUNCTION finance.scope_actor() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('finance.actor_id',true),'')::uuid $$;
