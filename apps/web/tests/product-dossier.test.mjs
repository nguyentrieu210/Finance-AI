import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('product revision forms use the authenticated same-origin adapter',async()=>{
 const form=await readFile(new URL('../src/features/workflow/RevisionForm.tsx',import.meta.url),'utf8');
 const workspace=await readFile(new URL('../src/product/DossierWorkspace.tsx',import.meta.url),'utf8');
 assert.match(form,/session\?'same-origin':'omit'/);
 assert.match(form,/session\?\{\}:token\?/);
 assert.match(workspace,/<RevisionForm[^>]* session dossierId=/);
 assert.match(workspace,/readOnly=\{d.status!=='DRAFT'\}/);
 assert.match(form,/If-Finance-Version/);
 assert.match(form,/Idempotency-Key/);
});
test('gateway exposes only the intended product dossier paths, not diagnostics',async()=>{
 const config=await readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8');
 const pattern=config.match(/^location ~ (.+) \{$/m)?.[1];
 assert.ok(pattern);
 const re=new RegExp(pattern);
 const id='00000000-0000-0000-0000-000000000001';
 for(const path of ['/product-api/dossiers','/product-api/dossiers/'+id+'/documents','/product-api/dossiers/'+id+'/requirements','/product-api/dossiers/'+id+'/revision-form','/product-api/dossiers/'+id+'/revision-form/validate','/product-api/dossiers/'+id+'/revision-form/values','/product-api/dossiers/'+id+'/revision-form/values/'+id])assert.ok(re.test(path),path);
 for(const path of ['/__diagnostics/dossiers/'+id+'/revision-form','/product-api/dossiers/'+id+'/approve','/product-api/dossiers/'+id+'/revision-form/values/'+id+'/extra','/product-api/dossiers/'+id+'/documents/download'])assert.ok(!re.test(path),path);
 assert.match(config,/auth_request \/_nv_session_check;/);
 assert.match(config,/proxy_set_header Authorization "Bearer \$nv_bearer";/);
 assert.match(config,/if \(\$nv_org_cross_origin\) \{ return 403; \}/);
});

test('table designer previews via narrow authenticated route without storing financial values',async()=>{
 const config=await readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8');
 const source=await readFile(new URL('../src/product/TableDesigner.tsx',import.meta.url),'utf8');
 const pattern=config.match(/^location ~ (.+) \{$/m)?.[1];assert.ok(pattern);
 const re=new RegExp(pattern);
 assert.ok(re.test('/product-api/forms/table-preview'));
 assert.ok(!re.test('/product-api/forms/table-preview/save'));
 assert.match(source,/credentials:'same-origin'/);
 assert.match(source,/result\.preview_only/);
 assert.match(source,/\/product-api\/forms\/table-preview/);
 assert.doesNotMatch(source,/localStorage|sessionStorage/);
});

test('repeatable forms use versioned draft save and stable row identities',async()=>{
 const form=await readFile(new URL('../src/features/workflow/RevisionForm.tsx',import.meta.url),'utf8');
 const designer=await readFile(new URL('../src/product/TableDesigner.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128038800_repeatable_form_rows.sql',import.meta.url),'utf8');
 assert.match(form,/id:crypto\.randomUUID\(\),values:\{\}/);
 assert.match(form,/rows\.length>=spec\.max_rows/);
 assert.match(designer,/receipt\.state!=='DRAFT'/);
 assert.match(designer,/Idempotency-Key/);
 assert.match(migration,/CREATE OR REPLACE FUNCTION finance\.form_values_valid/);
 assert.match(migration,/row_id=ANY\(row_ids\)/);
 assert.match(migration,/finance\.form_values_valid\(row_schema,row_value->'values'\)/);
});

test('saved table formulas are pinned and server outputs are displayed separately',async()=>{
 const designer=await readFile(new URL('../src/product/TableDesigner.tsx',import.meta.url),'utf8');
 const form=await readFile(new URL('../src/features/workflow/RevisionForm.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128038900_pinned_table_formula_validation.sql',import.meta.url),'utf8');
 assert.match(designer,/table:\{min_rows:1,max_rows:100,calculations:/);
 assert.match(form,/computed=\{report\?\.computed_tables\?\.\[f.key\]\}/);
 assert.match(migration,/finance\.form_table_calculations_valid\(spec,x\)/);
 assert.match(migration,/scale\(result\)>8/);
});

test('administrative catalog uses immutable versions and scoped authenticated routes',async()=>{
 const ui=await readFile(new URL('../src/product/DossierTypeAdmin.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128039000_dossier_type_catalog.sql',import.meta.url),'utf8');
 const route=await readFile(new URL('../src/product/routes.ts',import.meta.url),'utf8');
 assert.match(ui,/expected_version/);
 assert.match(ui,/Idempotency-Key/);
 assert.match(route,/path==='\/admin\/dossier-types'/);
 assert.match(migration,/FORCE ROW LEVEL SECURITY/);
 assert.match(migration,/BEFORE UPDATE OR DELETE/);
 assert.match(migration,/p\.state='DRAFT'/);
 assert.match(migration,/UNIQUE\(tenant_id,company_id,code,version\)/);
});

test('dossier draft binds exact component versions without activating runtime policy',async()=>{
 const ui=await readFile(new URL('../src/product/DossierTypeAdmin.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128039100_dossier_type_component_pins.sql',import.meta.url),'utf8');
 const repository=await readFile(new URL('../../../crates/workflow/src/dossier_type_repository.rs',import.meta.url),'utf8');
 assert.match(ui,/form_version_id/);
 assert.match(ui,/workflow_version_id/);
 assert.match(ui,/template_version_ids/);
 assert.match(ui,/\/product-api\/dossier-types\/components/);
 assert.match(migration,/FOREIGN KEY\(tenant_id,company_id,form_version_id\)/);
 assert.match(migration,/duplicate template pin/);
 assert.match(migration,/v\.policy_id,v\.author_id/);
 assert.match(repository,/components_in_tx/);
 assert.match(repository,/state='DRAFT'/);
});

test('supplemental document rules are pinned and cannot replace core policy',async()=>{
 const ui=await readFile(new URL('../src/product/DossierTypeAdmin.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128039200_dossier_document_requirements.sql',import.meta.url),'utf8');
 const engine=await readFile(new URL('../../../crates/documents/src/requirements.rs',import.meta.url),'utf8');
 assert.match(ui,/document_rules/);
 assert.match(ui,/OR · chứng từ thay thế/);
 assert.match(ui,/AND · đủ từng loại/);
 assert.match(migration,/condition must match pinned form field/);
 assert.match(engine,/Mode::All/);
 assert.match(engine,/Outcome::Unknown/);
});

test('export runtime seals template sets and rejects incomplete multi-template receipts',async()=>{
 const migration=await readFile(new URL('../../../migrations/20261128039300_sealed_export_template_plan.sql',import.meta.url),'utf8');
 const worker=await readFile(new URL('../../../apps/worker/src/render_material.rs',import.meta.url),'utf8');
 const adapter=await readFile(new URL('../../../apps/tools/src/office.rs',import.meta.url),'utf8');
 const exportRepo=await readFile(new URL('../../../crates/templates/src/export.rs',import.meta.url),'utf8');
 assert.match(migration,/'template_plan',template_plan/);
 assert.match(migration,/runtime_export_additional_templates/);
 assert.match(migration,/incomplete template set receipt/);
 assert.match(worker,/extra.len\(\)\s*!=\s*expected_additional/);
 assert.match(adapter,/receive_bundle_frame/);
 assert.match(adapter,/bundle-manifest.json/);
 assert.match(exportRepo,/template_ids.len\(\)\s*>\s*32/);
});

test('workflow designer uses server baseline, exact versions and authenticated draft revision',async()=>{
 const ui=await readFile(new URL('../src/product/WorkflowDesigner.tsx',import.meta.url),'utf8');
 const repository=await readFile(new URL('../../../crates/workflow/src/repository.rs',import.meta.url),'utf8');
 const gateway=await readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8');
 const pattern=gateway.match(/^location ~ (.+) \{$/m)?.[1];assert.ok(pattern);
 const re=new RegExp(pattern),id='00000000-0000-0000-0000-000000000001';
 for(const path of ['/product-api/workflows','/product-api/workflows/defaults','/product-api/workflows/'+id+'/definition','/product-api/workflows/'+id+'/revise'])assert.ok(re.test(path));
 assert.ok(!re.test('/product-api/workflows/'+id+'/publish'));
 assert.match(ui,/If-Finance-Version/);
 assert.match(ui,/Idempotency-Key/);
 assert.match(repository,/expected_edges\(\)\s*\.into_iter\(\)/);
 assert.match(repository,/designer_version/);
 assert.match(repository,/baseline_is_complete_and_cannot_remove_core_guards/);
});

test('approval chain configuration uses scoped directory and preserves independent decision gates',async()=>{
 const ui=await readFile(new URL('../src/product/DossierTypeAdmin.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128039400_dossier_approval_chain.sql',import.meta.url),'utf8');
 const engine=await readFile(new URL('../../../crates/workflow/src/approval_chain.rs',import.meta.url),'utf8');
 assert.match(ui,/approval_stages/);
 assert.match(ui,/approval-directory/);
 assert.match(ui,/moveStage/);
 assert.match(migration,/workflow pin required/);
 assert.match(migration,/m.role='POLICY_ADMIN'/);
 assert.match(engine,/value\.currency\s*!=\s*min\.currency/);
 assert.match(engine,/candidate\.actor\s*==\s*owner/);
 assert.match(engine,/receipt\.binding\s*!=\s*binding/);
 assert.match(engine,/candidate.scoped_approval_grant/);
});

test('runtime dossier type requires independent activation and exact immutable pins',async()=>{
 const migration=await readFile(new URL('../../../migrations/20261128039500_runtime_dossier_type.sql',import.meta.url),'utf8');
 const ui=await readFile(new URL('../src/product/DossierTypeActivation.tsx',import.meta.url),'utf8');
 const create=await readFile(new URL('../src/product/DossierWorkspace.tsx',import.meta.url),'utf8');
 const draft=await readFile(new URL('../../../crates/workflow/src/draft.rs',import.meta.url),'utf8');
 assert.match(migration,/x.author_id=a/);
 assert.match(migration,/p.checker_id/);
 assert.match(migration,/x.document_rules='\[\]'::jsonb AND x.approval_stages='\[\]'::jsonb/);
 assert.match(migration,/immutable dossier type pin/);
 assert.match(migration,/snapshot differs from pinned dossier type/);
 assert.match(migration,/BEFORE INSERT ON finance.preflight_request/);
 assert.match(ui,/!confirmed/);
 assert.match(create,/t.active&&t.compatible/);
 assert.match(draft,/finance.createDossier\/type\/v1/);
});

test('approval runtime binds actual decisions to current verified facts and sealed receipts',async()=>{
 const ui=await readFile(new URL('../src/product/ApprovalQueue.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128039600_runtime_approval_decisions.sql',import.meta.url),'utf8');
 const gateway=await readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8');
 assert.match(migration,/finance.runtime_verified_financial_facts/);
 assert.match(migration,/finance.approval_context\(t,c,d\) IS DISTINCT FROM ctx/);
 assert.match(migration,/supplemental approvals incomplete or stale/);
 assert.match(migration,/sealed approval receipt mismatch/);
 assert.match(migration,/z.decision IN \('RETURN','REJECT'\)/);
 assert.match(migration,/'APPROVE_ASSIGNED'=ANY/);
 assert.match(ui,/Idempotency-Key/);
 assert.match(ui,/detail\?\.digest!==selected.digest/);
 const re=new RegExp(gateway.match(/^location ~ (.+) \{$/m)[1]);
 assert.ok(re.test('/product-api/approvals'));
 assert.ok(re.test('/product-api/approvals/00000000-0000-0000-0000-000000000001/detail'));
 assert.ok(re.test('/product-api/approvals/00000000-0000-0000-0000-000000000001/decide'));
 assert.ok(!re.test('/product-api/approvals/00000000-0000-0000-0000-000000000001/pay'));
});

test('supplemental document rules are evaluated and sealed without replacing core checks',async()=>{
 const migration=await readFile(new URL('../../../migrations/20261128039700_runtime_document_requirements.sql',import.meta.url),'utf8');
 const ui=await readFile(new URL('../src/product/DossierWorkspace.tsx',import.meta.url),'utf8');
 const gateway=await readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8');
 assert.match(migration,/structural:=structural\|\|supplemental/);
 assert.match(migration,/DOCUMENT_CONDITION_UNVERIFIED/);
 assert.match(migration,/count\(DISTINCT j->>'sha256'\)/);
 assert.match(migration,/b.sha256_digest=u.declared_sha256/);
 assert.match(migration,/cr.document_requirements_digest IS DISTINCT FROM/);
 assert.match(migration,/invalid sealed document requirements/);
 assert.match(migration,/ds.owner_id|z.owner_id/);
 assert.match(ui,/type-requirements/);
 assert.match(ui,/chưa thay thế kết quả Preflight/);
 const re=new RegExp(gateway.match(/^location ~ (.+) \{$/m)[1]);
 assert.ok(re.test('/product-api/dossiers/00000000-0000-0000-0000-000000000001/type-requirements'));
});

test('financial calculation preview is authenticated and separated from ledger effects',async()=>{
 const engine=await readFile(new URL('../../../crates/financial/src/operations.rs',import.meta.url),'utf8');
 const repository=await readFile(new URL('../../../crates/workflow/src/dossier_type_repository.rs',import.meta.url),'utf8');
 const ui=await readFile(new URL('../src/product/FinancialPreview.tsx',import.meta.url),'utf8');
 const gateway=await readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8');
 assert.match(engine,/remaining_if_applied:\s*sub\(outstanding,\s*applied\)/);
 assert.match(engine,/mode\s*==\s*SettlementMode::Full\s*&&\s*r\.selected\s*!=\s*open/);
 assert.match(engine,/ranges.windows\(2\)/);
 assert.match(engine,/preview_only:\s*true,\s*verified:\s*false/);
 assert.match(engine,/supplier_caps_do_not_double_spend/);
 assert.match(repository,/financial_preview[\s\S]*?Role::Requester/);
 assert.match(ui,/data.verified!==false/);
 assert.match(ui,/credentials:'same-origin'/);
 const re=new RegExp(gateway.match(/^location ~ (.+) \{$/m)[1]);
 assert.ok(re.test('/product-api/financial/preview'));
 assert.ok(!re.test('/product-api/financial/pay'));
});

test('verified financial calculation binds preflight and snapshot, with separate settlement approval basis',async()=>{
 const migration=await readFile(new URL('../../../migrations/20261128039800_verified_calculation_material.sql',import.meta.url),'utf8');
 const ui=await readFile(new URL('../src/product/DossierWorkspace.tsx',import.meta.url),'utf8');
 const approval=await readFile(new URL('../src/product/ApprovalQueue.tsx',import.meta.url),'utf8');
 const gateway=await readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8');
 assert.match(migration,/total_amount<>amount\+extra_amount/);
 assert.match(migration,/hold.binding_material_hash/);
 assert.match(migration,/calculation IS DISTINCT FROM cr.calculation_material/);
 assert.match(migration,/approval_amount<\(stage->'minimum'->>'amount'\)::numeric/);
 assert.match(migration,/'refund_due',NULL/);
 assert.match(migration,/'ledger_effect',false/);
 assert.match(migration,/invalid sealed calculation/);
 assert.match(ui,/Kết quả lịch sử, không phải số dư hiện tại/);
 assert.match(approval,/selected.held_amount/);
 const re=new RegExp(gateway.match(/^location ~ (.+) \{$/m)[1]);
 assert.ok(re.test('/product-api/dossiers/00000000-0000-0000-0000-000000000001/calculation'));
});

test('office renderer expands declared tables using pinned formula engine and labeled totals',async()=>{
 const adapter=await readFile(new URL('../../../apps/tools/src/office.rs',import.meta.url),'utf8');
 const tables=await readFile(new URL('../../../apps/tools/src/office_tables.rs',import.meta.url),'utf8');
 assert.match(adapter,/office_tables::prepare\(material\)/);
 assert.match(adapter,/render_ooxml_tables/);
 assert.match(tables,/compiled.computed_tables\(&declared\)/);
 assert.match(tables,/row\._status/);
 assert.match(tables,/total_status/);
 assert.match(tables,/move_row\(row,\s*r,\s*shifted/);
 assert.match(tables,/numeric_safe/);
 assert.match(tables,/worksheet_shifts_total_and_merges/);
});
