import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {employeeSupplierV1 as packages} from '../src/product/reference-packages/employee-supplier-v1.ts';

test('five source branches retain exact required and optional evidence rules',()=>{
 assert.deepEqual(packages.map(p=>p.code),['HS01','HS02','HS03','HS04.1','HS04.2']);
 assert.deepEqual(packages.map(p=>p.kind),['ADVANCE','SETTLEMENT','SETTLEMENT','PAYMENT','PAYMENT']);
 const [a,b,c,d,e]=packages;
 assert.equal(a.rules.length,0);
 assert.deepEqual(b.rules.filter(r=>r.required).map(r=>r.code),['TRAVEL_DECISION']);
 assert.equal(b.rules.filter(r=>!r.required).length,3);
 assert.equal(c.rules.length,4);assert.ok(c.rules.every(r=>!r.required));
 assert.deepEqual(d.rules[0].categories,['CONTRACT','QUOTATION']);
 assert.deepEqual(e.rules.slice(0,3),d.rules);
 assert.deepEqual(e.rules.at(-1).categories,['ACCEPTANCE_RECORD','HANDOVER_RECORD']);
 assert.ok(e.rules.find(r=>r.code==='VAT_INVOICE').required);
 assert.deepEqual(c.rules.find(r=>r.code==='ORDINARY_INVOICE').categories,['ORDINARY_PURCHASE_INVOICE']);
 assert.deepEqual(packages.map(p=>p.templates.length),[2,2,2,1,1]);
});

test('form blueprints contain unique fields and exact all-row amount formulas',()=>{
 for(const p of packages){
  assert.equal(new Set(p.fields.map(f=>f.path)).size,p.fields.length);
  for(const f of p.fields){
   if(f.condition_ref)assert.ok(p.fields.find(g=>g.path===f.condition_ref&&g.type==='boolean'));
   if(!f.table)continue;
   const columns=new Set(f.table.row_schema.fields.map(c=>c.key));
   assert.equal(columns.size,f.table.row_schema.fields.length);
   for(const calc of f.table.calculations){
    assert.ok(columns.has(calc.expression.left)&&columns.has(calc.expression.right));
    assert.ok(!columns.has(calc.target));columns.add(calc.target);
   }
   assert.ok(f.table.totals.every(k=>columns.has(k)));
  }
 }
 for(const [code,key] of [['HS01','estimate'],['HS02','travel'],['HS03','purchases']]){
  const f=packages.find(p=>p.code===code).fields.find(f=>f.path===key);
  assert.deepEqual(f.table.totals,['amount']);
  assert.equal(f.table.calculations[0].expression.op,'multiply');
 }
});

test('package authoring uses exact form receipt and per-dossier runtime selectors',async()=>{
 const ui=await readFile(new URL('../src/product/DossierTypeAdmin.tsx',import.meta.url),'utf8');
 const migration=await readFile(new URL('../../../migrations/20261128039900_exact_dossier_components.sql',import.meta.url),'utf8');
 assert.match(ui,/c.family_id===receipt.id&&c.version===receipt.version/);
 assert.match(ui,/Idempotency-Key/);
 assert.match(ui,/draft.template_version_ids.length!==sourcePreset.templates.length/);
 assert.match(migration,/fv.id=selected_form/);
 assert.match(migration,/unnest\(typed_config.template_version_ids\) WITH ORDINALITY/);
 assert.match(migration,/typed template set incomplete/);
 assert.match(migration,/typed form unavailable/);
 assert.match(migration,/FORM_ASSERTIONS_REQUIRED/);
});
