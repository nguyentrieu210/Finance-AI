// Draft-only authoring aid. The effective end, evidence, mandatory checklist,
// exact field bindings and finance gate must be decided using authorized source records.
export const nvPolicyKinds=['PAYMENT','ADVANCE','SETTLEMENT'] as const;
export type NvPolicyKind=typeof nvPolicyKinds[number];
export const nvPolicyNames:Record<NvPolicyKind,string>={PAYMENT:'TCKT/QT-01 (2025) – Thanh toán',ADVANCE:'TCKT/QT-01 (2025) – Tạm ứng',SETTLEMENT:'TCKT/QT-01 (2025) – Quyết toán tạm ứng'};
export const nvClauseRefs:Record<NvPolicyKind,readonly [string,string][]> = {
 PAYMENT:[['IV.2.3','Điều kiện thanh toán'],['IV.2.4','Phương thức thanh toán'],['IV.4','Hóa đơn điện tử'],['V.1','Quy trình tạm ứng, thanh toán'],['PL01.I','Hồ sơ thanh toán']],
 ADVANCE:[['IV.1.3','Các trường hợp tạm ứng'],['IV.1.4','Hạn mức tạm ứng'],['IV.1.5','Thời hạn quyết toán và tạm ứng mới'],['IV.1.7','Các trường hợp không được tạm ứng'],['IV.1.8','Trách nhiệm phê duyệt'],['V.1','Quy trình tạm ứng, thanh toán'],['PL01.II','Hồ sơ tạm ứng']],
 SETTLEMENT:[['IV.1.5','Thời hạn quyết toán'],['IV.3.2','Quy định thanh toán tạm ứng'],['IV.4','Hóa đơn điện tử'],['V.2','Quy trình thanh toán tạm ứng'],['PL01.III','Hồ sơ thanh toán tạm ứng']]
};
export function nvPolicyDraft(kind:NvPolicyKind){
 return {name:nvPolicyNames[kind],dossier_kind:kind,effective_from:'2025-08-01',effective_to:'',source_document_id:'',clauses:JSON.stringify(nvClauseRefs[kind].map(([key])=>({key,evidence_id:''})),null,2),checklist:'[]',critical_fields:'[]',finance_gate:''};
}
export function validatePolicyDraft(v:Record<string,string>){
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const clauses=JSON.parse(v.clauses||'[]') as {key:string;evidence_id:string}[];
 const checks=JSON.parse(v.checklist||'[]') as {clause_key:string;document_kind:string;mandatory:boolean}[];
 if(!uuid.test(v.source_document_id??''))throw Error('Chọn chứng từ nguồn hợp lệ.');
 if(!v.effective_from||!v.effective_to||v.effective_from>=v.effective_to)throw Error('Xác định khoảng hiệu lực của chính sách.');
 if(!Array.isArray(clauses)||clauses.length<1||clauses.some(c=>!/^[A-Za-z0-9._-]{1,64}$/.test(c.key)||!uuid.test(c.evidence_id)))throw Error('Mỗi điều khoản phải có mã và bằng chứng nguồn hợp lệ.');
 if(new Set(clauses.map(c=>c.key)).size!==clauses.length||new Set(clauses.map(c=>c.evidence_id)).size!==clauses.length)throw Error('Mã điều khoản và bằng chứng phải không trùng nhau.');
 const keys=new Set(clauses.map(c=>c.key));
 if(!Array.isArray(checks)||!checks.some(c=>c.mandatory===true)||checks.some(c=>!keys.has(c.clause_key)||!(/^[A-Z_]{1,64}$/.test(c.document_kind)))||new Set(checks.map(c=>c.document_kind)).size!==checks.length)throw Error('Danh mục chứng từ phải có ít nhất một loại bắt buộc, liên kết điều khoản hợp lệ và không trùng loại. Không áp dụng yêu cầu riêng từng trường hợp cho cả loại giao dịch.');
}
