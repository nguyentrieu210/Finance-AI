-- Disposable PostgreSQL fixture only. No external data or production credentials.
BEGIN;
DO $$
DECLARE t uuid:='00000000-0000-0000-0000-000000000001'; c uuid:='00000000-0000-0000-0000-00000000000a';
 maker uuid:='00000000-0000-0000-0000-0000000003f0'; reviewer uuid:='00000000-0000-0000-0000-0000000003f1';
 p uuid:=gen_random_uuid(); cl uuid:=gen_random_uuid(); proposal uuid:=gen_random_uuid(); h bytea:=decode(repeat('71',32),'hex');
 day date:=(statement_timestamp() AT TIME ZONE 'UTC')::date; v bigint; actual uuid;
BEGIN
 INSERT INTO finance.policy_version(tenant_id,company_id,id,dossier_kind,author_id,effective_from,effective_until,source_digest)
 VALUES(t,c,p,'ADVANCE',maker,day,day+1,h);
 INSERT INTO finance.policy_clause(tenant_id,company_id,policy_id,id,clause_key,excerpt,source_digest,source_page)
 VALUES(t,c,p,cl,'WAVE2','Synthetic source clause for advance',h,1);
 INSERT INTO finance.checklist_item(tenant_id,company_id,policy_id,id,clause_id,document_kind,mandatory)
 VALUES(t,c,p,gen_random_uuid(),cl,'ADVANCE_REQUEST',true);
 UPDATE finance.policy_version SET state='IN_REVIEW' WHERE (tenant_id,company_id,id)=(t,c,p);
 UPDATE finance.policy_version SET state='PUBLISHED',checker_id=reviewer,published_at=clock_timestamp() WHERE (tenant_id,company_id,id)=(t,c,p);
 SELECT aggregate_version INTO v FROM finance.policy_version WHERE (tenant_id,company_id,id)=(t,c,p);
 PERFORM set_config('finance.tenant_id',t::text,true);
 PERFORM set_config('finance.company_id',c::text,true);
 PERFORM set_config('finance.actor_id',maker::text,true);
 actual:=finance.runtime_policy_proposal_submit(t,c,maker,proposal,p,v,cl,'RULE_DRAFT','Draft a clearer rule','Synthetic review','source clause',gen_random_uuid(),gen_random_uuid());
 IF actual<>proposal THEN RAISE EXCEPTION 'proposal receipt mismatch'; END IF;
 IF finance.runtime_policy_proposal_submit(t,c,maker,proposal,p,v,cl,'RULE_DRAFT','Draft a clearer rule','Synthetic review','source clause',gen_random_uuid(),gen_random_uuid())<>proposal
 THEN RAISE EXCEPTION 'proposal replay mismatch'; END IF;
 BEGIN
  PERFORM finance.runtime_policy_proposal_submit(t,c,maker,proposal,p,v,cl,'RULE_DRAFT','Changed replay','Synthetic review','source clause',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'changed replay accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM finance.runtime_policy_proposal_submit(t,c,maker,gen_random_uuid(),p,v,cl,'RULE_DRAFT','Draft','Synthetic review','fabricated citation',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'fabricated citation accepted';
 EXCEPTION WHEN check_violation THEN NULL; END;
 -- Grant both roles to maker solely inside rolled-back fixture to test independence.
 INSERT INTO finance.membership(tenant_id,company_id,actor_id,role) VALUES(t,c,maker,'FINANCE_APPROVER');
 BEGIN
  PERFORM finance.runtime_policy_proposal_review(t,c,maker,proposal,'ACCEPT_FOR_DRAFT','Self review',gen_random_uuid(),gen_random_uuid());
  RAISE EXCEPTION 'self review accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('finance.actor_id',reviewer::text,true);
 PERFORM finance.runtime_policy_proposal_review(t,c,reviewer,proposal,'ACCEPT_FOR_DRAFT','Independent review',gen_random_uuid(),gen_random_uuid());
 IF NOT EXISTS(SELECT 1 FROM finance.runtime_policy_proposal_list(t,c,reviewer,'00000000-0000-0000-0000-000000000000',100) x
 WHERE x.id=proposal AND x.decision='ACCEPT_FOR_DRAFT' AND x.reviewer_id=reviewer AND x.source_digest=encode(h,'hex'))
 OR NOT EXISTS(SELECT 1 FROM finance.policy_version WHERE (tenant_id,company_id,id,state,aggregate_version)=(t,c,p,'PUBLISHED',v))
 THEN RAISE EXCEPTION 'review must preserve policy and citation'; END IF;
 IF (SELECT count(*) FROM finance.audit_event WHERE (tenant_id,company_id,resource_id)=(t,c,proposal) AND action IN ('POLICY_PROPOSAL_SUBMITTED','POLICY_PROPOSAL_REVIEWED'))<>2
 THEN RAISE EXCEPTION 'proposal audit replay'; END IF;
 IF finance.vector_dims(finance.lexical_vector_v1('Hóa đơn'))<>256
 OR finance.vector_norm(finance.lexical_vector_v1('Hóa đơn'))<=0
 OR (finance.lexical_vector_v1('Hóa đơn') OPERATOR(finance.<=>) finance.lexical_vector_v1('Hóa đơn'))>0.000001
 THEN RAISE EXCEPTION 'local vector invariant'; END IF;
END $$;
ROLLBACK;
SELECT 'PASS: source-bound proposal, exact replay, no self review, independent review, audit and local vectors';
