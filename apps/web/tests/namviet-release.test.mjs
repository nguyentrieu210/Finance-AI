import test from 'node:test';
import assert from 'node:assert/strict';
import {cases,policyHashAllowed,verifiedTemplate,draftBody,exactBatch,exactRuntime,keyFor} from '../src/product/namviet-release.ts';
import {releasePackage} from '../src/product/reference-packages/namviet-release-package.ts';
const policies={PAYMENT:'p',ADVANCE:'a',SETTLEMENT:'s'};
const stages=[1,2,3,4].map(i=>({code:'STAGE_'+i,name:'Stage '+i,position_id:'pos'+i,department_mode:'company',department_id:null,minimum:null}));
const entries=cases.map(c=>({...draftBody(c,policies[c.kind],{form:'f',workflow:'w',templates:c.source_templates.map((_,i)=>'t'+i)},stages),id:c.code,version:1}));
test('shared package identifies all 19 cases and original source pin',()=>{
 assert.equal(cases.length,19);
 assert.equal(cases.reduce((n,c)=>n+c.rules.length,0),61);
 assert.equal(releasePackage.digest,'686da8a55cbf47328c9567c9eb4bd6bf60c3e1a3f7c7331bd8d75c1d1d347c71');
 assert.equal(policyHashAllowed('0'.repeat(64)),false);
 assert.equal(policyHashAllowed(releasePackage.sources.find(s=>s.key==='SCAN2025').sha256),true);
});
test('only exact registered template versions and original digests accepted',()=>{
 const c={id:'t',family_id:'f',role:'TEMPLATE',version:1,format:'XLSX'};
 const r={id:'f',policy_id:'p',version:1,state:'DRAFT',format:'XLSX',sha256:releasePackage.sources.find(s=>s.key==='M05.xlsx').sha256};
 assert.equal(verifiedTemplate(c,r,'p','M05.xlsx'),true);
 for(const mismatch of [{sha256:'fake'},{version:2},{policy_id:'q'},{state:'PUBLISHED'}])assert.equal(verifiedTemplate(c,{...r,...mismatch},'p','M05.xlsx'),false);
 assert.equal(verifiedTemplate(c,r,'p',null),false);
});
test('publication preparation checks exact rules and all case codes',()=>{
 assert.equal(exactBatch(entries,policies),true);
 assert.equal(exactBatch(entries.slice(1),policies),false);
 const altered=structuredClone(entries);altered[0].document_rules[0].required=false;
 assert.equal(exactBatch(altered,policies),false);
 assert.equal(exactBatch([...entries,entries[0]],policies),false);
 assert.throws(()=>draftBody(cases[0],'p',{form:'',workflow:'w',templates:['t']},stages));
 assert.throws(()=>draftBody(cases[0],'p',{form:'f',workflow:'w',templates:['t']},[stages[0],stages[0],stages[0]]));
});
test('activation selects only compatible exact pinned cases of the chosen policies',()=>{
 const runtime=entries.map(e=>({id:e.id,code:e.code,version:e.version,active:false,compatible:true,configuration:e}));
 assert.equal(exactRuntime(runtime,policies).length,19);
 assert.equal(exactRuntime(runtime.map((r,i)=>i===0?{...r,compatible:false}:r),policies).length,18);
 assert.equal(exactRuntime(runtime,{...policies,PAYMENT:'other'}).length,5);
});
test('idempotency key is stable but bound to actor, operation, payload, version',async()=>{
 const k=await keyFor('company:actor','policy/submit',{reason:'review'},'v1');
 assert.equal(k,await keyFor('company:actor','policy/submit',{reason:'review'},'v1'));
 assert.notEqual(k,await keyFor('company:actor','policy/submit',{reason:'review'},'v2'));
 assert.notEqual(k,await keyFor('company:other','policy/submit',{reason:'review'},'v1'));
});
