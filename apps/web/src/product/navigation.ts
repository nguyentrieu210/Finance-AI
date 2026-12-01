import type {operations} from '../generated/api';
import type {NavGroup} from '../ui-kit';
export type SessionScope=operations['getSessionScope']['responses'][200]['content']['application/json'];
type Role=SessionScope['roles'][number];
type Entry=readonly [string,string,string];
export const menu=[
 ['CÔNG VIỆC',[['/','Tổng quan','▦'],['/dossiers/new','Tạo hồ sơ','＋'],['/dossiers','Hồ sơ của tôi','▤'],['/finance/command-queue','Hồ sơ cần xử lý','▤']]],
 ['KIỂM SOÁT & PHÊ DUYỆT',[['/review','Chờ kiểm soát','✓'],['/approvals','Chờ phê duyệt','✓'],['/signing','Trình ký','✎'],['/risk','Rủi ro & ngoại lệ','◇']]],
 ['TÀI CHÍNH',[['/finance/reservations','Hạn mức & giữ chỗ','▥'],['/integration/reconciliation','Đối soát tích hợp','⇄']]],
 ['HỆ THỐNG',[['/admin/settings','Cài đặt','⚙'],['/audit','Nhật ký kiểm toán','◷'],['/ops','Công việc hệ thống','⚙']]]
] as const;
export const advancedMenu=[
 ['HỒ SƠ THEO NGHIỆP VỤ',[['/dossiers?kind=PAYMENT','Thanh toán','₫'],['/dossiers?kind=ADVANCE','Tạm ứng','↗'],['/dossiers?kind=SETTLEMENT','Quyết toán tạm ứng','↙']]],
 ['CẤU HÌNH NGHIỆP VỤ',[['/admin/ui-kit','UI Kit','▧'],['/admin/policies','Chính sách','▤'],['/admin/rules','Quy tắc','⌘'],['/admin/forms','Biểu mẫu','▧'],['/admin/forms/table-preview','Thiết kế bảng kê','▧'],['/admin/dossier-types','Loại hồ sơ','▤'],['/admin/dossier-types/documents','Cấu hình chứng từ','▧'],['/admin/dossier-types/activation','Kích hoạt loại hồ sơ','✓'],['/admin/simulation','Mô phỏng quy tắc','◇'],['/admin/templates','Mẫu tài liệu','▧'],['/admin/workflows','Quy trình','⌘'],['/admin/references','Dữ liệu tham chiếu','▦'],['/admin/organization','Tổ chức & phân quyền','◎'],['/financial/preview','Tính thử tài chính','₫']]]
] as const;
const has=(s:SessionScope|undefined,...roles:Role[])=>!!s&&roles.some(r=>s.roles.includes(r));
/** Navigation eligibility only; backend remains authoritative for resource scopes and commands. */
export function canOpen(to:string,s:SessionScope|undefined):boolean{
 const p=to.split('?')[0];
 if(p==='/'||p==='/invite'||p==='/login')return true;
 if(!s||!Array.isArray(s.roles)||!s.roles.length)return false;
 if(p==='/dossiers/new')return s.can_create_dossier&&has(s,'REQUESTER');
 if(p==='/dossiers')return has(s,'REQUESTER');
 if(p==='/review'||p.startsWith('/review/'))return has(s,'ACCOUNTANT');
 if(p==='/signing')return true;
 if(p==='/approvals')return has(s,'FINANCE_APPROVER');
 if(p==='/finance/command-queue'||p==='/ops')return true;
 if(p==='/finance/reservations')return has(s,'REQUESTER','ACCOUNTANT','FINANCE_APPROVER');
 if(p==='/risk')return has(s,'REQUESTER','ACCOUNTANT');
 if(p==='/integration/reconciliation')return has(s,'REQUESTER','FINANCE_APPROVER');
 if(p==='/audit')return has(s,'AUDITOR');
 if(p==='/admin/settings')return has(s,'ORG_ADMIN','POLICY_ADMIN','FINANCE_APPROVER');
 if(p==='/admin/organization')return has(s,'ORG_ADMIN');
 if(p==='/admin/dossier-types/activation')return has(s,'FINANCE_APPROVER');
 if(p==='/admin/policies'||p.startsWith('/admin/policies/'))return has(s,'POLICY_ADMIN','FINANCE_APPROVER');
 if(p==='/admin/references')return has(s,'REQUESTER','POLICY_ADMIN','FINANCE_APPROVER');
 if(p==='/financial/preview')return has(s,'REQUESTER');
 if(p.startsWith('/admin/'))return has(s,'POLICY_ADMIN');
 // Dossier detail and command routes use server-side per-resource capability checks.
 return true;
}
export function visibleGroups(groups:readonly NavGroup[],scope:SessionScope|undefined):NavGroup[]{
 return groups.flatMap(([group,items])=>{const allowed=items.filter(([to]:Entry)=>canOpen(to,scope));return allowed.length?[[group,allowed] as const]:[]});
}
