import test from 'node:test';
import assert from 'node:assert/strict';
import {checklistRules,evaluateChecklist,serverChecklist,checklistStateHint,requirementDescription} from '../src/product/document-checklist.ts';
import {intakeCases} from '../src/product/draft-intake.ts';
const doc=(kind,state='CLEAN',revision=1,sha256=kind)=>({id:kind+state+revision,kind,state,revision,sha256});
test('all cases include their original forms, existing requirements and optional supplemental evidence',()=>{
 for(const c of intakeCases){
  const rules=checklistRules(c);
  assert.equal(rules.filter(r=>r.required).length,c.rules.length+c.source_templates.length);
  assert.equal(rules.filter(r=>!r.required).length,1);
  assert.equal(new Set(rules.map(r=>r.code)).size,rules.length);
 }
});
test('only current clean/extracted file meets rule; pending, rejected and optional stay distinct',()=>{
 const rules=checklistRules(intakeCases[0]),find=(docs,complete=true)=>evaluateChecklist(rules,docs,1,complete).find(x=>x.rule.code==='PL01_R11').state;
 assert.equal(find([]),'missing');
 assert.equal(find([doc('SUPPLIER_PAYMENT_REQUEST','CLEAN',0)]),'missing');
 assert.equal(find([doc('SUPPLIER_PAYMENT_REQUEST','QUARANTINED')]),'pending');
 assert.equal(find([doc('SUPPLIER_PAYMENT_REQUEST','FAILED')]),'invalid');
 assert.equal(find([doc('SUPPLIER_PAYMENT_REQUEST','CLEAN')]),'complete');
 assert.equal(find([doc('SUPPLIER_PAYMENT_REQUEST','EXTRACTED')]),'complete');
 assert.equal(find([doc('SUPPLIER_PAYMENT_REQUEST')],false),'unknown');
 assert.equal(evaluateChecklist(rules,[],1,true).at(-1).state,'optional');
});
test('alternative group needs one file; distinct hashes prevent duplicate counts; conditions remain unresolved',()=>{
 const rules=checklistRules(intakeCases[0]),order=rules.find(r=>r.code==='PL01_R13');
 assert.equal(evaluateChecklist([order],[doc('CONTRACT')],1,true)[0].state,'complete');
 assert.equal(evaluateChecklist([{...order,minimum:2}],[doc('CONTRACT','CLEAN',1,'same'),doc('QUOTATION','CLEAN',1,'same')],1,true)[0].state,'missing');
 assert.equal(evaluateChecklist([{...order,condition:{unknown:true}}],[doc('CONTRACT')],1,true)[0].state,'review');
});

test('official document list is authoritative, version-bound, and preserves not-applicable and unresolved conditions',()=>{
 const view={preview_only:true,version:7,revision_id:'00000000-0000-0000-0000-000000000001',preflight_matches:false,items:[
  {key:'dossier_doc.A',label:'A',categories:['CUSTOM_CATEGORY'],mode:'any',minimum:1,condition:null,outcome:'FAIL',severity:'BLOCK',detail:'MISSING_DOCUMENT',evidence:[]},
  {key:'dossier_doc.B',label:'B',categories:['CONTRACT'],mode:'any',minimum:1,condition:{field:'x',equals:true},outcome:'UNKNOWN',severity:'BLOCK',detail:'CONDITION_UNKNOWN',evidence:[]},
  {key:'dossier_doc.C',label:'C',categories:['RECEIPT'],mode:'any',minimum:1,condition:{field:'x',equals:false},outcome:'NOT_APPLICABLE',severity:'BLOCK',detail:'CONDITION_FALSE',evidence:[]},
  {key:'dossier_doc.D',label:'D',categories:['INVOICE'],mode:'any',minimum:1,condition:null,outcome:'PASS',severity:'BLOCK',detail:'DOCUMENT_PRESENCE_SATISFIED',evidence:['INVOICECLEAN1']}
 ]};
 const rows=serverChecklist(view,[doc('CUSTOM_CATEGORY'),doc('CONTRACT'),doc('INVOICE')],1,7);
 assert.deepEqual(rows.map(r=>r.state),['missing','review','not_applicable','complete']);
 assert.deepEqual(rows.map(r=>r.rule.required),[true,true,false,true]);
 assert.equal(rows[3].acceptedCount,1);
 assert.throws(()=>serverChecklist(view,[],1,8),/phiên bản/);
 assert.throws(()=>serverChecklist({...view,items:[...view.items,view.items[0]]},[],1,7),/không hợp lệ/);
 assert.throws(()=>serverChecklist({...view,items:[{...view.items[0],categories:['DRAFT_INTAKE']}]},[],1,7),/không hợp lệ/);
});

test('requirement descriptions explain alternative and per-category counts without exposing unknown enum names',()=>{
 const requirement={label:'Hồ sơ giao dịch',categories:['INVOICE','CONTRACT'],mode:'any',minimum:2,condition:null};
 const labels={INVOICE:'Hóa đơn',CONTRACT:'Hợp đồng'};
 assert.match(requirementDescription(requirement,labels),/Chọn một trong các loại: Hóa đơn, Hợp đồng/);
 assert.match(requirementDescription({...requirement,mode:'all'},labels),/2 tệp cho mỗi loại/);
 const unknown=requirementDescription({...requirement,categories:['PRIVATE_CATEGORY'],condition:{field:'x',equals:true}},labels);
 assert.ok(unknown.includes('Hồ sơ giao dịch'));
 assert.ok(unknown.includes('Điều kiện áp dụng'));
 assert.ok(!unknown.includes('PRIVATE_CATEGORY'));
});
test('file completion is explained as presence, while incomplete and conditional requirements remain unresolved',()=>{
 assert.match(checklistStateHint('complete',false),/Nội dung chưa được xác nhận hợp lệ/);
 assert.match(checklistStateHint('complete',true),/Nội dung và số tiền được kiểm tra ở bước cuối/);
 assert.match(checklistStateHint('pending',true),/trước khi tính đủ/);
 assert.match(checklistStateHint('review',true),/Cần xác định điều kiện/);
 assert.match(checklistStateHint('unknown',true),/Chưa lấy đủ dữ liệu/);
});
