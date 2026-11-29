-- Run only in an independently authorized offline restore/audit environment
-- with full tenant-chain read access. Company runtime pages are insufficient.
-- psql -X -qAt -v ON_ERROR_STOP=1 -v tenant=<uuid> -v after=0 -v through=<seq> -f this_file > events.ndjson
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT jsonb_build_object(
 'tenant',tenant_id,'company',company_id,'id',id,'actor',actor_id,
 'command',command_id,'correlation',correlation_id,'resource',resource_id,
 'sequence',sequence,'unix_micros',(extract(epoch FROM occurred_at)*1000000)::bigint,
 'action',action,'previous',encode(previous_digest,'hex'),'digest',encode(digest,'hex'))::text
FROM finance.audit_event WHERE tenant_id=:'tenant'::uuid
 AND sequence>:'after'::bigint AND sequence<=:'through'::bigint
ORDER BY sequence;
COMMIT;
