import {contracts} from './contracts';
const titles=['Tổng quan','Hồ sơ của tôi','Tạo hồ sơ','Chi tiết hồ sơ','Chứng từ đính kèm','Xem chứng từ','Xác minh dữ liệu AI','Đối chiếu chứng từ','Danh mục chứng từ','Kiểm tra hồ sơ','Ngoại lệ','Xuất hồ sơ','Bàn giao hồ sơ','Hồ sơ chờ kiểm soát','Kiểm soát hồ sơ','Trạng thái thanh toán','Quy định tài chính','Soạn quy định','Điều kiện kiểm tra','Kiểm thử quy định','Thiết kế biểu mẫu','Mẫu Word / Excel','Luồng xử lý','Dữ liệu đối chiếu','Hạn mức & giữ chỗ','Tổ chức & phân quyền','Rủi ro & ngoại lệ','Đối soát tích hợp','Nhật ký kiểm toán','Công việc hệ thống'];
export const screens=contracts.map((r,i)=>({path:r[1],title:titles[i]??r[0]}));
export function resolve(path:string){if(path==='/signing')return {path,title:'Trình ký'};if(path==='/admin/ui-kit')return {path,title:'UI Kit'};if(path==='/admin/settings')return {path,title:'Cài đặt'};if(path==='/financial/preview')return {path,title:'Tính thử tài chính'};if(path==='/approvals')return {path,title:'Chờ phê duyệt'};if(path==='/admin/dossier-types/activation')return {path,title:'Kiểm duyệt & kích hoạt'};if(path==='/admin/dossier-types/documents')return {path,title:'Chứng từ cần nộp'};if(path==='/admin/dossier-types')return {path,title:'Loại hồ sơ'};if(path==='/admin/forms/table-preview')return {path,title:'Thiết kế bảng kê'};return (path==="/finance/command-queue"?{path,title:"Hồ sơ cần xử lý"}:/^\/dossiers\/[^/]+\/reservations$/.test(path)?{path:"/dossiers/:id/reservations",title:"Giữ hạn mức"}:path==="/admin/rules"?{path:"/admin/rules",title:"Điều kiện kiểm tra"}:path==="/admin/forms"?{path:"/admin/forms",title:"Biểu mẫu"}:undefined)??screens.find(s=>s.path===path)??screens.find(s=>s.path.includes(':id')&&s.path.split('/').length===path.split('/').length&&s.path.split('/').every((p,i)=>p===':id'?Boolean(path.split('/')[i]):p===path.split('/')[i]));}

export type Crumb={title:string;to?:string};
/** Presentation context only; never grants access to a dossier. Scoped to one history entry. */
export function isDossierCreateContext(location:string,state:unknown):boolean{
 const path=location.split('?')[0];
 if(path==='/dossiers/new')return true;
 return /^\/dossiers\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(path)&&!!state&&typeof state==='object'&&'financeWizardOrigin' in state&&state.financeWizardOrigin==='create';
}
export function breadcrumbs(location:string,creating=false):Crumb[]{
 const [path,search='']=location.split('?');
 const current=resolve(path);
 if(path==='/')return [{title:'Tổng quan'}];
 const out:Crumb[]=[{title:'Tổng quan',to:'/'}];
 if(creating||path==='/dossiers/new')return [...out,{title:'Tạo hồ sơ'}];
 const kind=new URLSearchParams(search).get('kind');
 const kindTitle=kind==='PAYMENT'?'Thanh toán':kind==='ADVANCE'?'Tạm ứng':kind==='SETTLEMENT'?'Quyết toán tạm ứng':undefined;
 if(path==='/dossiers'){
  if(kindTitle)out.push({title:'Hồ sơ của tôi',to:'/dossiers'},{title:kindTitle});
  else out.push({title:'Hồ sơ của tôi'});
  return out;
 }
 const parts=path.split('/');
 if(parts[1]==='dossiers'&&current){
  out.push({title:'Hồ sơ của tôi',to:'/dossiers'});
  if(parts[2]==='new'){if(kindTitle)out.push({title:kindTitle,to:'/dossiers?kind='+kind});out.push({title:'Tạo hồ sơ'});}
  else{if(parts.length>3)out.push({title:'Chi tiết hồ sơ',to:'/dossiers/'+parts[2]});out.push({title:current.title});}
  return out;
 }
 if(parts[1]==='review'&&parts.length>2&&current)out.push({title:'Hồ sơ chờ kiểm soát',to:'/review'});
 if(parts[1]==='admin'&&parts[2]!=='settings')out.push({title:'Cài đặt',to:'/admin/settings'});
 if(parts[1]==='admin'&&parts[2]==='policies'&&parts.length>3&&current)out.push({title:'Chính sách',to:'/admin/policies'});
 out.push({title:current?.title??'Không tìm thấy trang'});
 return out;
}
