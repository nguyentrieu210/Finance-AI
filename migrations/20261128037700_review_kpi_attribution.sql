-- E24: capture primary department at review creation. Never backfill
-- historical departments from mutable current staff assignments.
CREATE TABLE finance.review_kpi_attribution (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,review_id uuid NOT NULL,
 reviewer_id uuid NOT NULL,department_id uuid,department_code text,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,review_id),
 FOREIGN KEY(tenant_id,company_id,review_id) REFERENCES finance.accounting_review(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,reviewer_id) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,department_id) REFERENCES finance.organization_unit(tenant_id,company_id,id),
 CHECK((department_id IS NULL)=(department_code IS NULL))
);
ALTER TABLE finance.review_kpi_attribution ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.review_kpi_attribution FORCE ROW LEVEL SECURITY;
CREATE TRIGGER review_kpi_attribution_immutable BEFORE UPDATE OR DELETE ON finance.review_kpi_attribution
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.review_kpi_attribution TO finance_workflow_writer;
GRANT SELECT ON finance.staff_department,finance.organization_unit TO finance_workflow_writer;
CREATE POLICY kpi_workflow_staff_read ON finance.staff_department FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY kpi_workflow_unit_read ON finance.organization_unit FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY kpi_attribution_scope ON finance.review_kpi_attribution TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE FUNCTION finance.capture_review_kpi_attribution() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE dept uuid; code text;
BEGIN
 -- Unscoped disposable/legacy fixtures are not attributed.
 IF (NEW.tenant_id,NEW.company_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company())
 OR NEW.reviewer_id IS DISTINCT FROM finance.scope_actor() THEN RETURN NEW; END IF;
 SELECT u.id,u.code INTO dept,code FROM finance.staff_department sd
 JOIN finance.organization_unit u ON (u.tenant_id,u.company_id,u.id)=(sd.tenant_id,sd.company_id,sd.department_id)
 WHERE (sd.tenant_id,sd.company_id,sd.actor_id)=(NEW.tenant_id,NEW.company_id,NEW.reviewer_id)
 AND sd.active AND sd.is_primary AND u.active AND u.kind='DEPARTMENT';
 INSERT INTO finance.review_kpi_attribution(tenant_id,company_id,review_id,reviewer_id,department_id,department_code)
 VALUES(NEW.tenant_id,NEW.company_id,NEW.id,NEW.reviewer_id,dept,code);
 RETURN NEW;
END $$;
ALTER FUNCTION finance.capture_review_kpi_attribution() OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.capture_review_kpi_attribution() FROM PUBLIC;
CREATE TRIGGER capture_review_kpi_attribution AFTER INSERT ON finance.accounting_review
 FOR EACH ROW EXECUTE FUNCTION finance.capture_review_kpi_attribution();
CREATE FUNCTION finance.runtime_review_attribution_period(t uuid,c uuid,a uuid,lo timestamptz,hi timestamptz,dimension text,after_key text,n integer)
RETURNS TABLE(group_key text,department_code text,review_episodes bigint,distinct_cases bigint,accepted_episodes bigint,returned_episodes bigint,elapsed_review_seconds bigint,measured_episodes bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'auditor required' USING ERRCODE='42501'; END IF;
 IF lo IS NULL OR hi IS NULL OR NOT isfinite(lo) OR NOT isfinite(hi) OR lo>=hi OR hi-lo>interval '366 days' OR hi>statement_timestamp()
 OR dimension IS NULL OR dimension NOT IN ('department','reviewer') OR n IS NULL OR n NOT BETWEEN 1 AND 100
 OR (after_key IS NOT NULL AND octet_length(after_key)>64)
 THEN RAISE EXCEPTION 'invalid attribution filter' USING ERRCODE='22023'; END IF;
 RETURN QUERY WITH scoped AS (
 SELECT r.dossier_id,r.state,r.created_at,r.decided_at,
 CASE WHEN dimension='reviewer' THEN r.reviewer_id::text ELSE COALESCE(k.department_id::text,'UNKNOWN') END AS bucket,
 CASE WHEN dimension='department' THEN k.department_code ELSE NULL END AS code
 FROM finance.accounting_review r LEFT JOIN finance.review_kpi_attribution k
 ON (k.tenant_id,k.company_id,k.review_id)=(r.tenant_id,r.company_id,r.id)
 WHERE (r.tenant_id,r.company_id)=(t,c) AND r.state IN ('ACCEPTED','RETURNED') AND r.decided_at>=lo AND r.decided_at<hi
 )
 SELECT s.bucket,CASE WHEN count(DISTINCT s.code)=1 THEN min(s.code) ELSE NULL END,
 count(*),count(DISTINCT s.dossier_id),count(*) FILTER(WHERE s.state='ACCEPTED'),count(*) FILTER(WHERE s.state='RETURNED'),
 COALESCE(sum(floor(extract(epoch FROM s.decided_at-s.created_at))) FILTER(WHERE s.decided_at>=s.created_at),0)::bigint,
 count(*) FILTER(WHERE s.decided_at>=s.created_at)
 FROM scoped s WHERE after_key IS NULL OR s.bucket COLLATE "C">after_key COLLATE "C"
 GROUP BY s.bucket ORDER BY s.bucket COLLATE "C" LIMIT n;
END $$;
ALTER FUNCTION finance.runtime_review_attribution_period(uuid,uuid,uuid,timestamptz,timestamptz,text,text,integer) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_review_attribution_period(uuid,uuid,uuid,timestamptz,timestamptz,text,text,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_review_attribution_period(uuid,uuid,uuid,timestamptz,timestamptz,text,text,integer) TO finance_runtime;
