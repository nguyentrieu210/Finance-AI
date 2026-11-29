import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/features/policy/policyDiff.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { comparePolicies } = await import('data:text/javascript;base64,' + Buffer.from(compiled).toString('base64'));
const fixture = () => ({
  id:'a', company_id:'c', dossier_kind:'PAYMENT', name:'Policy', state:'DRAFT', version:1,
  effective_from:'2026-01-01', effective_to:'2027-01-01', criticality_complete:true,
  clauses:[{key:'K1',id:'cl1',excerpt:'Source',page:1}],
  checklist:[{clause_key:'K1',document_kind:'INVOICE',mandatory:true}],
  critical_fields:[{clause_key:'K1',field_path:'invoice.total'}],
  finance_gate:{clause_key:'K1',amount_path:'invoice.total',currency_path:'invoice.currency',resource_kinds:['BUDGET','INVOICE'],resource_keys:{BUDGET:'b',INVOICE:'i'}},
});

test('semantic comparison ignores cloned IDs and object/set order', () => {
  const a=fixture(), b=fixture();
  b.id='b'; b.clauses[0].id='cl2'; b.finance_gate.resource_kinds.reverse();
  b.finance_gate.resource_keys={INVOICE:'i',BUDGET:'b'};
  assert.deepEqual(comparePolicies(a,b),[]);
});
test('changed clause and removed mandatory item are visible', () => {
  const a=fixture(), b=fixture(); b.clauses[0].excerpt='Changed'; b.checklist=[];
  const changes=comparePolicies(a,b);
  assert.equal(changes.length,2);
  assert.ok(changes.some(x=>x.key==='INVOICE' && x.after===null));
  assert.ok(changes.some(x=>x.key==='K1' && x.after.includes('Changed')));
});
test('cross company/kind and duplicate keys fail closed', () => {
  const a=fixture(), b=fixture(); b.company_id='other';
  assert.throws(()=>comparePolicies(a,b));
  b.company_id=a.company_id; b.dossier_kind='ADVANCE';
  assert.throws(()=>comparePolicies(a,b));
  b.dossier_kind=a.dossier_kind; b.clauses.push({...b.clauses[0]});
  assert.throws(()=>comparePolicies(a,b));
});
