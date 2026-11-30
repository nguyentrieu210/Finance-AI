CREATE TABLE finance.audit_event(
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,actor_id uuid NOT NULL,
 command_id uuid NOT NULL,correlation_id uuid NOT NULL,resource_id uuid NOT NULL,action text NOT NULL,
 PRIMARY KEY(tenant_id,company_id,id),UNIQUE(tenant_id,company_id,command_id,action),
 CHECK(action IN ('SIGNING_APPROVAL_RECORDED','SIGNING_ELECTRONIC_INTENT_RECORDED','SIGNING_DIGITAL_INTENT_RECORDED','SIGNING_ARTIFACT_VERIFIED','SIGNING_RESULT_RECONCILIATION_REQUIRED'))
);
CREATE TABLE finance.outbox(
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,command_id uuid NOT NULL,
 resource_id uuid NOT NULL,event_type text NOT NULL,
 PRIMARY KEY(tenant_id,company_id,id),UNIQUE(tenant_id,company_id,command_id,event_type),
 CHECK(event_type IN ('SIGNING_APPROVAL_RECORDED','SIGNING_ELECTRONIC_INTENT_RECORDED','SIGNING_DIGITAL_INTENT_RECORDED','SIGNING_ARTIFACT_VERIFIED','SIGNING_RESULT_RECONCILIATION_REQUIRED'))
);
