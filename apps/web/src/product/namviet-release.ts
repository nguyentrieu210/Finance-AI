import {releasePackage} from './reference-packages/namviet-release-package.ts';
export type Kind='PAYMENT'|'ADVANCE'|'SETTLEMENT';
export type Policy={id:string;company_id:string;name:string;state:string;version:number;hash:string;effective_from?:string;effective_to?:string};
export type PolicyDetail={id:string;company_id:string;version:number;state:string;dossier_kind:string;author_id:string;effective_from:string;effective_to:string;criticality_complete:boolean;finance_gate:unknown;clauses:unknown[];checklist:unknown[]};
export type Component={id:string;family_id:string;role:'FORM'|'WORKFLOW'|'TEMPLATE';name:string;version:number;format:string|null};
export type Stage={code:string;name:string;position_id:string;department_mode:'dossier'|'company';department_id:null;minimum:null};
export type Entry={id:string;code:string;kind:string;name:string;version:number;policy_id:string;archived:boolean;form_version_id:string|null;workflow_version_id:string|null;template_version_ids:string[];document_rules:unknown[];approval_stages:unknown[]};
export type Runtime={id:string;code:string;name:string;version:number;active:boolean;compatible:boolean;configuration:{policy_id:string;form_version_id:string|null;workflow_version_id:string|null;template_version_ids:string[];document_rules:unknown[];approval_stages:unknown[]}};
export type SourceReceipt={id:string;policy_id:string;version:number;state:string;format:string;sha256:string};
export type Case=typeof releasePackage.cases[number];
export type Selection={form:string;workflow:string;templates:string[]};
export const kinds:Kind[]=['PAYMENT','ADVANCE','SETTLEMENT'];
export const labels:Record<Kind,string>={PAYMENT:'Thanh toán',ADVANCE:'Tạm ứng',SETTLEMENT:'Quyết toán'};
export const cases=releasePackage.cases;
export const sourceHash=(key:string)=>releasePackage.sources.find(s=>s.key===key)?.sha256;
export const policyHashAllowed=(hash:string)=>[sourceHash('QT2025'),sourceHash('SCAN2025')].includes(hash.toLowerCase());
export function verifiedTemplate(c:Component|undefined,r:SourceReceipt|undefined,policy:string,sourceKey:string|null){
 return !!sourceKey&&!!c&&!!r&&c.role==='TEMPLATE'&&c.family_id===r.id&&c.version===r.version&&r.policy_id===policy&&r.state==='DRAFT'&&r.format===c.format&&r.sha256.toLowerCase()===sourceHash(sourceKey);
}
export function draftBody(c:Case,policy:string,selection:Selection,stages:Stage[]){
 if(!selection.form||!selection.workflow||selection.templates.length!==c.source_templates.length||selection.templates.some(x=>!x)||new Set(selection.templates).size!==selection.templates.length||stages.length<3||new Set(stages.map(x=>x.position_id)).size!==stages.length)throw Error('Thiếu liên kết biểu mẫu, quy trình, mẫu xuất hoặc cấp phê duyệt.');
 return {code:c.code,name:c.name,description:c.description,kind:c.kind,policy_id:policy,expected_version:0,archived:false,form_version_id:selection.form,workflow_version_id:selection.workflow,template_version_ids:selection.templates,document_rules:c.rules,approval_stages:stages};
}
function canonical(x:unknown):string{if(Array.isArray(x))return '['+x.map(canonical).join(',')+']';if(x&&typeof x==='object')return '{'+Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>JSON.stringify(k)+':'+canonical(v)).join(',')+'}';return JSON.stringify(x)??'null'}
export function exactBatch(entries:Entry[],policies:Record<string,string>){
 return cases.every(c=>{
  const matches=entries.filter(e=>e.code===c.code&&!e.archived);
  return matches.length===1&&matches[0].policy_id===policies[c.kind]&&matches[0].kind===c.kind&&!!matches[0].form_version_id&&!!matches[0].workflow_version_id&&matches[0].template_version_ids.length===c.source_templates.length&&canonical(matches[0].document_rules)===canonical(c.rules)&&matches[0].approval_stages.length>=3;
 });
}
export function exactRuntime(items:Runtime[],policies:Record<string,string>){
 return cases.map(c=>items.find(i=>i.code===c.code&&i.compatible&&i.configuration?.policy_id===policies[c.kind]&&!!i.configuration.form_version_id&&!!i.configuration.workflow_version_id&&i.configuration.template_version_ids.length===c.source_templates.length&&canonical(i.configuration.document_rules)===canonical(c.rules)&&i.configuration.approval_stages.length>=3)).filter((v):v is Runtime=>!!v);
}
export async function keyFor(scope:string,path:string,body:unknown,version=''){
 const bytes=new TextEncoder().encode(JSON.stringify([scope,path,version,body]));
 return 'nv2025-'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
