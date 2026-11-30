// Draft mapping of PL01 TCKT/QT-01, not published policy. Paper-copy counts
// are not digital file counts. Blank/conditional N cells require manual review.
import {namViet2025} from './nam-viet-2025';
type Kind='PAYMENT'|'ADVANCE'|'SETTLEMENT';
type Rule={code:string;label:string;categories:string[];mode:'any';minimum:number;required:boolean;condition:null};
const r=(row:number,label:string,...categories:string[]):Rule=>({code:'PL01_R'+row,label,categories,mode:'any',minimum:1,required:true,condition:null});
const supplier=(row:number)=>r(row,'Đề nghị thanh toán của NCC','SUPPLIER_PAYMENT_REQUEST');
const order=(row:number)=>r(row,'Xác nhận đặt hàng (1 trong 3)','QUOTATION','PURCHASE_ORDER','CONTRACT');
const basis=(row:number)=>r(row,'Căn cứ thực hiện công việc','WORK_BASIS');
const invoice=(row:number)=>r(row,'Hóa đơn','INVOICE','VAT_INVOICE');
const commercial=(row:number)=>r(row,'Invoice (hóa đơn thương mại)','COMMERCIAL_INVOICE');
const contract=(row:number)=>r(row,'Hợp đồng kinh tế','CONTRACT');
const mappings:Record<string,Rule[]>={
 'I.1.1.a':[supplier(11),order(13),basis(17),r(18,'Hồ sơ liên quan theo hợp đồng','CONTRACT_SUPPORT')],
 'I.1.1.b':[supplier(20),order(22)],
 'I.1.2.a':[supplier(31),invoice(32),order(33),r(36,'Biên bản bàn giao hàng hóa','HANDOVER_RECORD'),basis(37)],
 'I.1.2.b':[invoice(41),order(42),r(45,'Biên bản nghiệm thu dịch vụ','ACCEPTANCE_RECORD'),basis(46)],
 'I.2.1.a':[basis(52),supplier(53),commercial(54),contract(55)],
 'I.2.1.b':[supplier(65),commercial(66),contract(67),basis(70)],
 'I.2.2.a':[basis(75),supplier(76),commercial(77),contract(78),r(79,'Vận đơn','BILL_OF_LADING'),r(80,'Tờ khai hải quan đã thông quan','CUSTOMS_DECLARATION'),r(81,'Chứng nhận xuất xứ','CERTIFICATE_OF_ORIGIN'),r(82,'Chứng nhận chất lượng','CERTIFICATE_OF_QUALITY'),r(83,'Packing list','PACKING_LIST'),r(84,'Chứng nhận bảo hành','WARRANTY_CERTIFICATE'),r(85,'Thông báo hàng đến','ARRIVAL_NOTICE')],
 'I.2.2.b':[supplier(88),commercial(89),contract(90),r(91,'Nghiệm thu dịch vụ hoặc bàn giao phần mềm theo loại dịch vụ','ACCEPTANCE_RECORD','SOFTWARE_HANDOVER'),basis(93)],
 'I.3.1':[r(98,'Bảng lương','PAYROLL'),{...r(98,'Bảng chấm công','TIMESHEET'),code:'PL01_R98_TIME'}], // method-specific bank/cash schedules reviewed separately
 'I.3.2':[r(102,'Bảng tổng hợp trích nộp','PAYROLL_CONTRIBUTION_SUMMARY'),r(103,'Bảng tính chi tiết trích nộp','PAYROLL_CONTRIBUTION_DETAIL')],
 'I.3.3':[r(105,'Quyết định hoặc đề xuất được duyệt','APPROVED_PROPOSAL','APPROVAL_DECISION'),r(106,'Danh sách bảng kê đính kèm','BONUS_LIST')],
 'I.3.4':[invoice(108)],
 'I.3.5':[r(110,'Hợp đồng thuê khoán/thời vụ','LABOR_CONTRACT'),r(111,'Đề nghị thanh toán của tổ trưởng','TEAM_LEADER_REQUEST'),r(113,'CCCD nhân sự thuê ngoài','WORKER_IDENTITY'),r(114,'Nghiệm thu/thanh lý hợp đồng','ACCEPTANCE_RECORD','CONTRACT_LIQUIDATION')],
 'I.3.6':[r(117,'Báo giá học phí','QUOTATION'),invoice(118)],
 'II.1':[basis(122)],
 'II.2':[basis(125)],
 'III.1':[r(129,'Quyết định cử đi công tác','TRAVEL_DECISION'),r(130,'Giấy đi đường','TRAVEL_PAPER')],
 'III.2':[r(133,'Văn bản ủy quyền thanh toán thay được CTQ duyệt','PAYMENT_AUTHORIZATION'),invoice(134),basis(136),r(138,'Biên nhận chuyển khoản CBNV đến NCC','TRANSFER_RECEIPT')],
 'III.3':[invoice(140)]
};
export const nv2025Drafts=namViet2025.cases.map(c=>({
 source:c[0],code:'NV-'+c[0].toUpperCase(),kind:(c[0].startsWith('III.')?'SETTLEMENT':c[0].startsWith('II.')?'ADVANCE':'PAYMENT') as Kind,
 name:c[2],description:'TCKT/QT-01 · PL01 '+c[0]+' · dòng '+c[3]+'. Mẫu '+c[4]+'. '+(c[0]==='II.2'?'01–02 ngày làm việc (ô hợp nhất O120:O125)':c[5]+' ngày làm việc')+'. Cần đối chiếu điều kiện, bản gốc/scan và thẩm quyền trước ban hành.',
 forms:c[4],rules:mappings[c[0]]
}));
// These are selectable upload categories, never a classification or acceptance decision.
export const nvDocumentCategories:Record<string,string>={
 PURCHASE_ORDER:'Đơn đặt hàng',WORK_BASIS:'Căn cứ thực hiện công việc',CONTRACT_SUPPORT:'Hồ sơ liên quan theo hợp đồng',COMMERCIAL_INVOICE:'Hóa đơn thương mại',BILL_OF_LADING:'Vận đơn',CUSTOMS_DECLARATION:'Tờ khai hải quan',CERTIFICATE_OF_ORIGIN:'Chứng nhận xuất xứ',CERTIFICATE_OF_QUALITY:'Chứng nhận chất lượng',PACKING_LIST:'Phiếu đóng gói',WARRANTY_CERTIFICATE:'Chứng nhận bảo hành',ARRIVAL_NOTICE:'Thông báo hàng đến',SOFTWARE_HANDOVER:'Biên bản bàn giao phần mềm',PAYROLL:'Bảng lương',TIMESHEET:'Bảng chấm công',PAYROLL_CONTRIBUTION_SUMMARY:'Bảng tổng hợp trích nộp',PAYROLL_CONTRIBUTION_DETAIL:'Bảng tính chi tiết trích nộp',APPROVED_PROPOSAL:'Đề xuất đã duyệt',APPROVAL_DECISION:'Quyết định phê duyệt',BONUS_LIST:'Danh sách tiền thưởng',LABOR_CONTRACT:'Hợp đồng thuê khoán/thời vụ',TEAM_LEADER_REQUEST:'Đề nghị tổ trưởng',WORKER_IDENTITY:'CCCD nhân sự thuê ngoài',CONTRACT_LIQUIDATION:'Thanh lý hợp đồng',PAYMENT_AUTHORIZATION:'Ủy quyền thanh toán thay',PAYROLL_BANK_LIST:'Bảng kê lương ngân hàng',PAYROLL_CASH_LIST:'Bảng kê lương tiền mặt',OUTSOURCED_PAYROLL:'Bảng thanh toán thuê ngoài'
};
