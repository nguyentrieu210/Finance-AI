-- E24: explicit reason classification, not an inference from free-text.
-- Provisional reporting taxonomy only; no change to review decision.
CREATE TABLE finance.review_return_category (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,review_id uuid NOT NULL,id uuid NOT NULL,actor_id uuid NOT NULL,
 category text NOT NULL CHECK(category IN ('MISSING_DOCUMENT','DATA_MISMATCH','POLICY_REQUIREMENT','FINANCIAL_CONTROL','EXTERNAL_RECONCILIATION','OTHER')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,review_id),UNIQUE(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,review_id) REFERENCES finance.accounting_review(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,id) REFERENCES finance.audit_event(tenant_id,company_id,id)
);
ALTER TABLE finance.review_return_category ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.review_return_category FORCE ROW LEVEL SECURITY;
CREATE TRIGGER review_return_category_immutable BEFORE UPDATE OR DELETE ON finance.review_return_category
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.review_return_category TO finance_workflow_writer;
CREATE POLICY review_category_scope ON finance.review_return_category TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor());
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'REVIEW_RETURN_CLASSIFIED');
END $$;
CREATE POLICY workflow_return_category_audit ON finance.audit_event FOR INSERT TO finance_workflow_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor() AND action='REVIEW_RETURN_CLASSIFIED');
CREATE FUNCTION finance.runtime_classify_review_return(t uuid,c uuid,a uuid,rid uuid,cat text,cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior finance.review_return_category%ROWTYPE;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR rid IS NULL OR cmd IS NULL OR corr IS NULL
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='ACCOUNTANT' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 OR NOT EXISTS(SELECT 1 FROM finance.accounting_review r WHERE (r.tenant_id,r.company_id,r.id,r.reviewer_id)=(t,c,rid,a) AND r.state='RETURNED')
 THEN RAISE EXCEPTION 'review classification forbidden' USING ERRCODE='42501'; END IF;
 IF cat IS NULL OR cat NOT IN ('MISSING_DOCUMENT','DATA_MISMATCH','POLICY_REQUIREMENT','FINANCIAL_CONTROL','EXTERNAL_RECONCILIATION','OTHER')
 THEN RAISE EXCEPTION 'unknown classification' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.review.classify/v1/'||t||'/'||c||'/'||rid,0));
 SELECT x.* INTO prior FROM finance.review_return_category x WHERE (x.tenant_id,x.company_id,x.review_id)=(t,c,rid);
 IF FOUND THEN
  IF prior.category<>cat OR prior.actor_id<>a THEN RAISE EXCEPTION 'classification already recorded' USING ERRCODE='23514'; END IF;
  RETURN prior.id;
 END IF;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,rid,'REVIEW_RETURN_CLASSIFIED');
 INSERT INTO finance.review_return_category(tenant_id,company_id,review_id,id,actor_id,category)
 VALUES(t,c,rid,cmd,a,cat);
 RETURN cmd;
END $$;
ALTER FUNCTION finance.runtime_classify_review_return(uuid,uuid,uuid,uuid,text,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_classify_review_return(uuid,uuid,uuid,uuid,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_classify_review_return(uuid,uuid,uuid,uuid,text,uuid,uuid) TO finance_runtime;
CREATE FUNCTION finance.runtime_return_categories(t uuid,c uuid,a uuid,lo timestamptz,hi timestamptz)
RETURNS TABLE(category text,episodes bigint,distinct_cases bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'auditor required' USING ERRCODE='42501'; END IF;
 IF lo IS NULL OR hi IS NULL OR NOT isfinite(lo) OR NOT isfinite(hi) OR lo>=hi OR hi-lo>interval '366 days' OR hi>statement_timestamp()
 THEN RAISE EXCEPTION 'invalid category period' USING ERRCODE='22023'; END IF;
 RETURN QUERY SELECT COALESCE(k.category,'UNKNOWN'),count(*),count(DISTINCT r.dossier_id)
 FROM finance.accounting_review r LEFT JOIN finance.review_return_category k
 ON (k.tenant_id,k.company_id,k.review_id)=(r.tenant_id,r.company_id,r.id)
 WHERE (r.tenant_id,r.company_id)=(t,c) AND r.state='RETURNED' AND r.decided_at>=lo AND r.decided_at<hi
 GROUP BY COALESCE(k.category,'UNKNOWN') ORDER BY COALESCE(k.category,'UNKNOWN');
END $$;
ALTER FUNCTION finance.runtime_return_categories(uuid,uuid,uuid,timestamptz,timestamptz) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_return_categories(uuid,uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_return_categories(uuid,uuid,uuid,timestamptz,timestamptz) TO finance_runtime;
