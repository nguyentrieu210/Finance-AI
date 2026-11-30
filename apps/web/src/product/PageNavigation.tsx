import {RouteTabs,PageHeading,type RouteTab,type IconName} from '../ui-kit';
import {canOpen,type SessionScope} from './navigation';
import {resolve} from './routes';
const settingsGroups:{label:string;icon:IconName;items:RouteTab[]}[]=[
 {label:'Tổng hợp',icon:'dashboard',items:[{to:'/admin/settings',label:'Tổng hợp cấu hình'}]},
 {label:'Tổ chức',icon:'users',items:[{to:'/admin/organization',label:'Tổ chức & phân quyền'}]},
 {label:'Chính sách & quy tắc',icon:'clipboard',items:[{to:'/admin/policies',label:'Chính sách'},{to:'/admin/rules',label:'Quy tắc'},{to:'/admin/simulation',label:'Mô phỏng'}]},
 {label:'Biểu mẫu & tài liệu',icon:'file',items:[{to:'/admin/forms',label:'Biểu mẫu'},{to:'/admin/forms/table-preview',label:'Thiết kế bảng kê'},{to:'/admin/templates',label:'Mẫu tài liệu'}]},
 {label:'Quy trình & hồ sơ',icon:'workflow',items:[{to:'/admin/workflows',label:'Quy trình'},{to:'/admin/dossier-types',label:'Loại hồ sơ'},{to:'/admin/dossier-types/activation',label:'Ban hành'}]},
 {label:'Dữ liệu & công cụ',icon:'settings',items:[{to:'/admin/references',label:'Dữ liệu tham chiếu'},{to:'/financial/preview',label:'Tính thử tài chính'},{to:'/admin/ui-kit',label:'UI Kit'}]}
];
export function SettingsNavigation({path,scope,onNavigate}:{path:string;scope:SessionScope;onNavigate:(to:string)=>void}){
 const groups=settingsGroups.map(g=>({...g,items:g.items.filter(i=>canOpen(i.to,scope))})).filter(g=>g.items.length);
 const match=groups.flatMap(g=>g.items).filter(i=>path===i.to||path.startsWith(i.to+'/')).sort((a,b)=>b.to.length-a.to.length)[0];
 const group=groups.find(g=>g.items.some(i=>i.to===match?.to))??groups[0];
 return <div className="nv-sticky-navigation nv-settings-navigation"><RouteTabs label="Nhóm cài đặt" items={groups.map(g=>({to:g.items[0].to,label:g.label,icon:g.icon}))} active={group?.items[0].to??''} onNavigate={onNavigate}/>{group&&group.items.length>1&&<RouteTabs label="Chức năng cài đặt" items={group.items} active={match?.to??''} onNavigate={onNavigate}/>}</div>;
}
const descriptions:Record<string,[string,IconName]> = {
 '/dossiers':['Theo dõi, tìm kiếm và xử lý hồ sơ trong phạm vi được cấp quyền.','folder'],
 '/review':['Kiểm tra chứng từ, số liệu và các hồ sơ chờ kế toán kiểm soát.','clipboard'],
 '/approvals':['Xem hồ sơ và thực hiện quyết định trong phạm vi thẩm quyền.','check'],
 '/risk':['Theo dõi tín hiệu rủi ro và xử lý ngoại lệ có căn cứ.','risk'],
 '/finance/command-queue':['Danh sách hồ sơ mà tài khoản được phép truy cập và thực hiện nghiệp vụ.','folder'],
 '/finance/reservations':['Theo dõi hạn mức khả dụng, đã sử dụng và đang giữ chỗ.','money'],
 '/integration/reconciliation':['Đối soát giao dịch và xác minh các kết quả chưa xác định.','swap'],
 '/audit':['Tra cứu lịch sử thao tác và biên nhận kiểm toán.','clock'],
 '/ops':['Theo dõi hàng đợi xử lý và tình trạng dịch vụ.','settings'],
 '/admin/settings':['Quản lý cấu hình nghiệp vụ, tổ chức và phân quyền tập trung.','settings'],
 '/admin/organization':['Quản lý thành viên, đơn vị và quyền truy cập.','users'],
 '/admin/policies':['Quản lý phiên bản chính sách và hiệu lực áp dụng.','clipboard'],
 '/admin/rules':['Thiết lập quy tắc kiểm tra và điều kiện nghiệp vụ.','workflow'],
 '/admin/forms':['Quản lý biểu mẫu và cấu trúc dữ liệu theo phiên bản.','file'],
 '/admin/forms/table-preview':['Thiết kế, kiểm tra cấu trúc bảng kê.','table'],
 '/admin/templates':['Quản lý mẫu tài liệu và phiên bản kết xuất.','file'],
 '/admin/workflows':['Cấu hình luồng xử lý, kiểm soát và phê duyệt.','workflow'],
 '/admin/dossier-types':['Liên kết chính sách, biểu mẫu và quy trình cho từng loại hồ sơ.','folder'],
 '/admin/dossier-types/activation':['Kiểm duyệt độc lập và ban hành cấu hình đủ điều kiện.','check'],
 '/admin/simulation':['Mô phỏng kết quả quy tắc trước khi áp dụng.','chart'],
 '/admin/references':['Quản lý nguồn dữ liệu tham chiếu và trạng thái xác minh.','table'],
 '/financial/preview':['Tính thử số liệu theo dữ liệu khai báo; không ghi nhận giao dịch.','money'],
 '/dossiers/:id':['Nhập thông tin, kiểm tra yêu cầu và theo dõi hồ sơ.','file'],
 '/dossiers/:id/documents':['Tải chứng từ, theo dõi kiểm tra an toàn và xử lý tài liệu.','folder'],
 '/dossiers/:id/viewer':['Xem bằng chứng và tài liệu gốc đã xác minh.','search'],
 '/dossiers/:id/fields':['Đối chiếu kết quả trích xuất với bằng chứng nguồn.','clipboard'],
 '/dossiers/:id/matching':['Đối chiếu các chứng từ và xử lý sai lệch.','swap'],
 '/dossiers/:id/checklist':['Theo dõi yêu cầu chứng từ theo chính sách.','check'],
 '/dossiers/:id/checks':['Kiểm tra điều kiện nghiệp vụ trước khi chuyển bước.','check'],
 '/dossiers/:id/waivers':['Quản lý đề nghị ngoại lệ và căn cứ xử lý.','risk'],
 '/dossiers/:id/exports':['Theo dõi kết xuất hồ sơ và tài liệu theo phiên bản.','file'],
 '/dossiers/:id/handoffs':['Theo dõi biên nhận bàn giao và xác nhận tích hợp.','swap'],
 '/dossiers/:id/payment':['Xem trạng thái thanh toán theo nguồn được xác minh.','money'],
 '/dossiers/:id/reservations':['Kiểm tra và quản lý giữ hạn mức cho hồ sơ.','money'],
 '/review/:id':['Kiểm soát hồ sơ và ghi nhận quyết định theo quyền.','clipboard']
};
export function BusinessPageHeading({path,kind}:{path:string;kind:string}){
 const route=resolve(path);if(!route||path==='/'||path==='/dossiers/new'||path==='/admin/ui-kit')return null;
 const key=route.path,entry=descriptions[path]??descriptions[key]??(path.startsWith('/admin/policies/')?descriptions['/admin/policies']:path.startsWith('/admin/forms/')?descriptions['/admin/forms']:path.startsWith('/admin/rules/')?descriptions['/admin/rules']:undefined);
 if(!entry)return null;
 const title=path==='/dossiers'?(kind==='PAYMENT'?'Thanh toán':kind==='ADVANCE'?'Tạm ứng':kind==='SETTLEMENT'?'Quyết toán tạm ứng':route.title):route.title;
 return <PageHeading title={title} description={entry[0]} icon={entry[1]}/>;
}
export function DossierNavigation({path,scope,onNavigate}:{path:string;scope:SessionScope;onNavigate:(to:string)=>void}){
 const m=path.match(/^\/dossiers\/([^/]+)(?:\/([^/]+))?$/);if(!m||m[1]==='new'||!scope.roles.includes('REQUESTER'))return null;
 const base='/dossiers/'+m[1];
 const tabs:RouteTab[]=[{to:base,label:'Thông tin',icon:'file'},{to:base+'/documents',label:'Chứng từ',icon:'folder'},{to:base+'/fields',label:'Xác minh OCR',icon:'clipboard'},{to:base+'/checklist',label:'Danh mục'},{to:base+'/checks',label:'Kiểm tra'},{to:base+'/exports',label:'Xuất hồ sơ'},{to:base+'/viewer',label:'Bằng chứng'},{to:base+'/matching',label:'Đối chiếu'},{to:base+'/reservations',label:'Hạn mức'},{to:base+'/waivers',label:'Ngoại lệ'},{to:base+'/handoffs',label:'Bàn giao'},{to:base+'/payment',label:'Thanh toán'}];
 return <div className="nv-sticky-navigation"><RouteTabs label="Các phân hệ hồ sơ" items={tabs} active={path} onNavigate={onNavigate}/></div>;
}
