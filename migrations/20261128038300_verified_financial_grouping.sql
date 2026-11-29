-- Correct grouped fact aggregation without correlated ungrouped JSON columns.
-- Repair the evidence alias collision in verified financial aggregation.
-- Keep existing migration checksums, function owner, privileges and financial guards.
CREATE OR REPLACE FUNCTION finance.runtime_verified_financial_facts(t uuid,c uuid,d uuid,rev uuid,pid uuid,v bigint)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE hold_id uuid; hold finance.reservation%ROWTYPE; fr finance.financial_resource%ROWTYPE;
 snap finance.reference_snapshot%ROWTYPE; row_data jsonb; held numeric; result jsonb:='[]'; prefix text; k uuid; ev jsonb; minimum numeric; all_ev jsonb:='[]'; amount_ev jsonb; mat jsonb; grouped jsonb; fact record; matched jsonb; overdue boolean:=false; advance_ev jsonb:='[]';
BEGIN
 hold_id:=finance.current_bound_reservation(t,c,d,rev,pid,v);
 IF hold_id IS NULL THEN RETURN '[]'::jsonb; END IF;
 SELECT * INTO STRICT hold FROM finance.reservation x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,hold_id);
 mat:=finance.bound_finance_material(t,c,d,rev,pid,v,hold.resource_ids);
 IF mat IS NULL THEN RETURN '[]'::jsonb; END IF;
 SELECT coalesce(jsonb_agg(DISTINCT e ORDER BY e),'[]'::jsonb) INTO amount_ev
 FROM jsonb_array_elements(mat->'fields') fld CROSS JOIN LATERAL jsonb_array_elements(fld->'evidence') e;
 FOR k IN SELECT z FROM unnest(hold.resource_ids) z ORDER BY z LOOP
  SELECT * INTO STRICT fr FROM finance.financial_resource x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,k);
  SELECT * INTO STRICT snap FROM finance.reference_snapshot x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,fr.snapshot_id);
  SELECT item INTO row_data FROM jsonb_array_elements(snap.import_payload) item
   WHERE jsonb_build_array('MANUAL_API',item->>'source_key')::text=fr.source_key;
  IF row_data IS NULL OR jsonb_typeof(row_data->'evidence_ids') IS DISTINCT FROM 'array'
    OR jsonb_array_length(row_data->'evidence_ids')=0 THEN RETURN '[]'::jsonb; END IF;
  SELECT coalesce(sum(coalesce(l.line_remaining,r.remaining)),0) INTO held FROM finance.reservation_line l
   JOIN finance.reservation r ON (r.tenant_id,r.company_id,r.id)=(l.tenant_id,l.company_id,l.reservation_id)
   WHERE (l.tenant_id,l.company_id,l.resource_id)=(t,c,k) AND r.id<>hold_id AND r.state IN ('RESERVED','COMMITTED','PARTIAL');
  SELECT coalesce(jsonb_agg(DISTINCT e ORDER BY e),'[]'::jsonb) INTO ev
   FROM jsonb_array_elements((row_data->'evidence_ids')||amount_ev) e;
  IF jsonb_array_length(ev)>64 THEN RETURN '[]'::jsonb; END IF;
  prefix:=lower(fr.resource_kind);
  IF fr.resource_kind='ADVANCE' THEN
   advance_ev:=advance_ev||ev;
   overdue:=overdue OR (fr.cap-fr.consumed>0 AND (clock_timestamp() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date>COALESCE((fr.reference_details->'extension'->>'new_due')::date,(fr.reference_details->>'due_date')::date));
  END IF;
  IF fr.cap-fr.consumed-held < (SELECT (z->>'allocated')::numeric FROM jsonb_array_elements(mat->'resources') z WHERE z->>'id'=fr.id::text) THEN RETURN '[]'::jsonb; END IF;
  all_ev:=all_ev||ev;
  result:=result||jsonb_build_array(
   jsonb_build_object('path',prefix||'.remaining','value',(fr.cap-fr.consumed-held)::text,'currency',fr.currency,'verified',true,'evidence',ev),
   jsonb_build_object('path',prefix||'.cap','value',fr.cap::text,'currency',fr.currency,'verified',true,'evidence',ev),
   jsonb_build_object('path',prefix||'.consumed','value',fr.consumed::text,'currency',fr.currency,'verified',true,'evidence',ev),
   jsonb_build_object('path',prefix||'.other_holds','value',held::text,'currency',fr.currency,'verified',true,'evidence',ev));
 END LOOP;
 SELECT coalesce(jsonb_agg(DISTINCT e ORDER BY e),'[]'::jsonb) INTO all_ev FROM jsonb_array_elements(all_ev) e;
 -- Aggregate amounts and evidence independently: expanding evidence must not
 -- multiply a resource's amount, and evidence deduplication is per fact path.
 WITH facts AS (
  SELECT item.value->>'path' AS fact_path,(item.value->>'value')::numeric AS fact_amount,item.value->'evidence' AS fact_evidence
  FROM jsonb_array_elements(result) AS item(value)
 ), amounts AS (
  SELECT f.fact_path,sum(f.fact_amount) AS amount FROM facts f GROUP BY f.fact_path
 ), evidences AS (
  SELECT f.fact_path,jsonb_agg(DISTINCT e.value ORDER BY e.value) AS evidence
  FROM facts f CROSS JOIN LATERAL jsonb_array_elements(f.fact_evidence) AS e(value)
  GROUP BY f.fact_path
 )
 SELECT coalesce(jsonb_agg(jsonb_build_object('path',a.fact_path,'value',a.amount::text,'currency',hold.currency,'verified',true,'evidence',coalesce(e.evidence,'[]'::jsonb)) ORDER BY a.fact_path),'[]'::jsonb)
 INTO grouped FROM amounts a LEFT JOIN evidences e ON e.fact_path=a.fact_path;
 SELECT min((x->>'value')::numeric) INTO minimum FROM jsonb_array_elements(grouped) x WHERE x->>'path' LIKE '%.remaining';
 result:=grouped;
 IF jsonb_array_length(advance_ev)>0 THEN
  SELECT coalesce(jsonb_agg(DISTINCT e ORDER BY e),'[]') INTO advance_ev FROM jsonb_array_elements(advance_ev) e;
  result:=result||jsonb_build_array(jsonb_build_object('path','advance.overdue','value',overdue::text,'verified',true,'evidence',advance_ev));
 END IF;
 matched:=finance.verified_acceptance_material(t,c,d,rev,pid,hold_id);
 IF matched IS NULL THEN RETURN '[]'::jsonb; END IF;
 result:=result||(matched->'facts');
 IF mat->'extra_settlement'<>'null'::jsonb THEN
  result:=result||jsonb_build_array(jsonb_build_object('path','settlement.extra_verified','value','true','verified',true,'evidence',mat->'extra_settlement'->'evidence'));
 END IF;
 IF minimum IS NULL OR jsonb_array_length(all_ev)>64 THEN RETURN '[]'::jsonb; END IF;
 RETURN result||jsonb_build_array(
  jsonb_build_object('path','finance.payable_cap','value',minimum::text,'currency',hold.currency,'verified',true,'evidence',all_ev),
  jsonb_build_object('path','finance.requested','value',hold.amount::text,'currency',hold.currency,'verified',true,'evidence',amount_ev),
  jsonb_build_object('path','reference.fresh','value','true','verified',true,'evidence',all_ev));
END $$;
