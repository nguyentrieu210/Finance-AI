import {intakeCases} from './draft-intake.ts';
export type ChecklistRule={code:string;label:string;categories:readonly string[];mode:string;minimum:number;required:boolean;condition:unknown;description?:string};
export type ChecklistDocument={id:string;kind:string;state:string;revision:number;sha256:string};
export type ChecklistState='complete'|'missing'|'pending'|'invalid'|'optional'|'review'|'unknown'|'not_applicable';
const accepted=new Set(['CLEAN','EXTRACTED']);
const pending=new Set(['PENDING_UPLOAD','QUARANTINED','PROCESSING']);
const invalid=new Set(['REJECTED','FAILED']);
export const templateCategories:Record<string,{kind:string;label:string}>={
 M01:{kind:'ADVANCE_REQUEST',label:'M01 – Đề nghị tạm ứng'},M02:{kind:'PAYMENT_REQUEST',label:'M02 – Đề nghị thanh toán'},M03:{kind:'ADVANCE_SETTLEMENT',label:'M03 – Quyết toán tạm ứng'},
 M04:{kind:'NV_M04_TRAVEL_ALLOWANCE',label:'M04 – Bảng kê phụ cấp công tác phí'},M05:{kind:'NV_M05_PURCHASE_LIST',label:'M05 – Bảng kê mua hàng'},M06:{kind:'NV_M06_COST_ESTIMATE',label:'M06 – Bảng kê dự trù chi phí'},M07:{kind:'NV_M07_REIMBURSEMENT',label:'M07 – Đề nghị hoàn trả'},'07-LĐTL':{kind:'OUTSOURCED_PAYROLL',label:'07-LĐTL – Bảng thanh toán nhân công thuê ngoài'}
};
const descriptions:Record<string,string>={
 SUPPLIER_PAYMENT_REQUEST:'Văn bản đề nghị thanh toán do nhà cung cấp lập; đối chiếu nội dung và số tiền.',
 QUOTATION:'Báo giá, đơn đặt hàng hoặc hợp đồng phù hợp với giao dịch.',
 WORK_BASIS:'Quyết định, đề xuất hoặc tài liệu làm căn cứ thực hiện công việc.',
 CONTRACT_SUPPORT:'Chứng từ, phụ lục hoặc tài liệu liên quan theo điều khoản hợp đồng.',
 INVOICE:'Hóa đơn phù hợp với hàng hóa, dịch vụ và khoản chi đề nghị.',
 COMMERCIAL_INVOICE:'Hóa đơn thương mại của nhà cung cấp nước ngoài.',
 CONTRACT:'Hợp đồng kinh tế đã ký hoặc tài liệu hợp đồng phù hợp.',
 HANDOVER_RECORD:'Biên bản giao nhận hàng hóa, ghi nhận việc bàn giao.',
 ACCEPTANCE_RECORD:'Biên bản nghiệm thu hoặc tài liệu bàn giao theo loại công việc.',
 TRAVEL_DECISION:'Quyết định cử đi công tác hoặc văn bản được cấp có thẩm quyền duyệt.',
 TRAVEL_PAPER:'Giấy đi đường của người đi công tác.',
 PAYMENT_AUTHORIZATION:'Văn bản ủy quyền thanh toán thay đã được duyệt.',
 TRANSFER_RECEIPT:'Chứng từ chuyển khoản chứng minh khoản thanh toán liên quan.',
 PAYROLL:'Bảng lương của kỳ thanh toán.',
 TIMESHEET:'Bảng chấm công làm căn cứ tính lương.',
 WORKER_IDENTITY:'Giấy tờ định danh của nhân sự thuê ngoài theo quy định; chỉ tải khi thuộc phạm vi được phép.',
 OTHER_EVIDENCE:'Tài liệu giải trình hoặc chứng từ hỗ trợ thêm; không thay thế giấy tờ bắt buộc.'
};
export function checklistRules(c:typeof intakeCases[number]):ChecklistRule[]{
 const templates=c.source_templates.map(t=>{const m=templateCategories[t.code];return m?{code:'FORM_'+t.code,label:m.label,categories:[m.kind],mode:'any',minimum:1,required:true,condition:null,description:'Biểu mẫu '+t.code+' theo danh mục nghiệp vụ. Đính kèm bản đã điền; bản khai báo nội bộ không thay thế biểu mẫu này.'}:undefined}).filter((r):r is NonNullable<typeof r>=>!!r);
 return [...templates,...c.rules.map(r=>({...r,description:descriptions[r.categories[0]]??'Đính kèm '+r.label.toLocaleLowerCase('vi-VN')+' tương ứng với giao dịch và kiểm tra nội dung trước khi gửi.'})),{code:'EXTRA_EVIDENCE',label:'Tài liệu giải trình bổ sung',categories:['OTHER_EVIDENCE'],mode:'any',minimum:1,required:false,condition:null,description:descriptions.OTHER_EVIDENCE}];
}
export function evaluateChecklist<T extends ChecklistDocument>(rules:readonly ChecklistRule[],docs:readonly T[],revision:number,completeList:boolean){
 const usable=docs.filter(d=>d.revision===revision&&d.kind!=='DRAFT_INTAKE'&&d.state!=='SUPERSEDED');
 return rules.map(rule=>{
  const matching=usable.filter(d=>rule.categories.includes(d.kind));
  const distinct=(items:ChecklistDocument[])=>new Set(items.map(d=>d.sha256||d.id)).size;
  const good=matching.filter(d=>accepted.has(d.state));
  const enough=rule.minimum>0&&(rule.mode==='all'?rule.categories.every(k=>distinct(good.filter(d=>d.kind===k))>=rule.minimum):rule.mode==='any'&&distinct(good)>=rule.minimum);
  const state:ChecklistState=!completeList?'unknown':rule.condition!==null||!['all','any'].includes(rule.mode)?'review':enough?'complete':matching.some(d=>pending.has(d.state))?'pending':matching.some(d=>invalid.has(d.state))?'invalid':rule.required?'missing':'optional';
  return {rule,matching,acceptedCount:distinct(good),state};
 });
}
export const checklistStatus:Record<ChecklistState,{label:string;tone:'success'|'danger'|'warning'|'neutral'|'info'}>={
 not_applicable:{label:'Không áp dụng',tone:'neutral'},complete:{label:'✓ Đã bổ sung đủ',tone:'success'},missing:{label:'Thiếu – cần bổ sung',tone:'danger'},pending:{label:'Đang chờ kiểm tra',tone:'warning'},invalid:{label:'Tệp lỗi – cần bổ sung lại',tone:'danger'},optional:{label:'Chưa bổ sung (tùy chọn)',tone:'neutral'},review:{label:'Cần xác định điều kiện',tone:'warning'},unknown:{label:'Chưa xác định',tone:'neutral'}
};

/** Presence and file safety do not certify the underlying business content. */
export function checklistStateHint(state:ChecklistState,official:boolean):string{
 if(state==='complete')return official?'Đủ tệp theo điều kiện hiện tại. Nội dung và số tiền được kiểm tra ở bước cuối.':'Đủ tệp đã kiểm tra an toàn theo hướng dẫn. Nội dung chưa được xác nhận hợp lệ.';
 if(state==='pending')return 'Tệp đã được tiếp nhận hoặc đang tải; chờ kiểm tra an toàn trước khi tính đủ.';
 if(state==='review')return 'Cần xác định điều kiện áp dụng theo thông tin hồ sơ. Bổ sung thông tin hoặc liên hệ người phụ trách.';
 if(state==='invalid')return 'Tệp chưa đạt kiểm tra. Xem trạng thái tệp và bổ sung bản phù hợp.';
 if(state==='unknown')return 'Chưa lấy đủ dữ liệu hiện hành để xác nhận. Hãy cập nhật danh sách.';
 if(state==='not_applicable')return 'Máy chủ xác định mục này không áp dụng cho hồ sơ hiện tại.';
 if(state==='optional')return 'Bổ sung khi có tài liệu liên quan; mục này không tính vào tiến độ bắt buộc.';
 return 'Cần bổ sung đủ tệp theo yêu cầu trước khi hoàn thiện hồ sơ.';
}
export function requirementDescription(rule:Pick<ChecklistRule,'label'|'categories'|'mode'|'minimum'|'condition'>,labels:Readonly<Record<string,string>>={}):string{
 const names=rule.categories.map(k=>labels[k]);
 const categories=names.every(Boolean)?(rule.mode==='all'?'Cần đủ từng loại: ':'Chọn một trong các loại: ')+names.join(', ')+'. ':'Đính kèm chứng từ phù hợp với mục “'+rule.label+'”. ';
 return categories+'Tối thiểu '+rule.minimum+' tệp'+(rule.mode==='all'?' cho mỗi loại':'')+'.'+(rule.condition!==null?' Điều kiện áp dụng được xác định theo thông tin hồ sơ.':'');
}

export type ServerRequirementView={items:{key:string;label:string;categories:string[];mode:'any'|'all';minimum:number;condition:unknown;outcome:'PASS'|'FAIL'|'UNKNOWN'|'NOT_APPLICABLE';severity:'BLOCK'|'INFO';detail:string;evidence:string[]}[];preview_only:true;version:number;revision_id:string;preflight_matches:boolean};
/** Official supplemental requirements are decided by the scoped server; never
 * replace unknown, conditional, or stale results with a client-side guess. */
export function serverChecklist<T extends ChecklistDocument>(view:ServerRequirementView|undefined,docs:readonly T[],revision:number,version:number){
 if(!view||view.preview_only!==true||view.version!==version||!Array.isArray(view.items))throw Error('Danh mục chứng từ chưa đúng phiên bản hồ sơ.');
 const seen=new Set<string>();
 return view.items.map(item=>{
  if(!item||typeof item.key!=='string'||!item.key||seen.has(item.key)||typeof item.label!=='string'||!Array.isArray(item.categories)||!item.categories.length||item.categories.some(k=>typeof k!=='string'||!/^[A-Z][A-Z0-9_]{0,63}$/.test(k)||k==='DRAFT_INTAKE')||!['any','all'].includes(item.mode)||!Number.isSafeInteger(item.minimum)||item.minimum<1||!['PASS','FAIL','UNKNOWN','NOT_APPLICABLE'].includes(item.outcome)||!['BLOCK','INFO'].includes(item.severity)||!Array.isArray(item.evidence)||item.evidence.some(id=>typeof id!=='string'))throw Error('Danh mục chứng từ từ máy chủ không hợp lệ.');
  seen.add(item.key);
  const rule:ChecklistRule={code:item.key,label:item.label,categories:item.categories,mode:item.mode,minimum:item.minimum,required:item.severity==='BLOCK'&&item.outcome!=='NOT_APPLICABLE',condition:item.condition,description:requirementDescription(item)};
  const matching=docs.filter(d=>d.revision===revision&&d.state!=='SUPERSEDED'&&d.kind!=='DRAFT_INTAKE'&&item.categories.includes(d.kind));
  const state:ChecklistState=item.outcome==='NOT_APPLICABLE'?'not_applicable':item.outcome==='PASS'?'complete':item.outcome==='UNKNOWN'?(matching.some(d=>pending.has(d.state))?'pending':'review'):matching.some(d=>invalid.has(d.state))?'invalid':rule.required?'missing':'optional';
  return {rule,matching,acceptedCount:new Set(matching.filter(d=>item.evidence.includes(d.id)&&accepted.has(d.state)).map(d=>d.sha256||d.id)).size,state};
 });
}
