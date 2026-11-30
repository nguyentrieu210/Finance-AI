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
const pageIcons:Record<string,IconName> = {
 '/dossiers':'folder',
 '/review':'clipboard',
 '/approvals':'check',
 '/risk':'risk',
 '/finance/command-queue':'folder',
 '/finance/reservations':'money',
 '/integration/reconciliation':'swap',
 '/audit':'clock',
 '/ops':'settings',
 '/admin/settings':'settings',
 '/admin/organization':'users',
 '/admin/policies':'clipboard',
 '/admin/rules':'workflow',
 '/admin/forms':'file',
 '/admin/forms/table-preview':'table',
 '/admin/templates':'file',
 '/admin/workflows':'workflow',
 '/admin/dossier-types':'folder',
 '/admin/dossier-types/activation':'check',
 '/admin/simulation':'chart',
 '/admin/references':'table',
 '/financial/preview':'money',
 '/dossiers/:id':'file',
 '/dossiers/:id/documents':'folder',
 '/dossiers/:id/viewer':'search',
 '/dossiers/:id/fields':'clipboard',
 '/dossiers/:id/matching':'swap',
 '/dossiers/:id/checklist':'check',
 '/dossiers/:id/checks':'check',
 '/dossiers/:id/waivers':'risk',
 '/dossiers/:id/exports':'file',
 '/dossiers/:id/handoffs':'swap',
 '/dossiers/:id/payment':'money',
 '/dossiers/:id/reservations':'money',
 '/review/:id':'clipboard'
};
export function BusinessPageHeading({path,kind}:{path:string;kind:string}){
 const route=resolve(path);if(!route||path==='/'||path==='/dossiers/new'||path==='/admin/ui-kit')return null;
 const key=route.path,entry=pageIcons[path]??pageIcons[key]??(path.startsWith('/admin/policies/')?pageIcons['/admin/policies']:path.startsWith('/admin/forms/')?pageIcons['/admin/forms']:path.startsWith('/admin/rules/')?pageIcons['/admin/rules']:undefined);
 if(!entry)return null;
 const title=path==='/dossiers'?(kind==='PAYMENT'?'Thanh toán':kind==='ADVANCE'?'Tạm ứng':kind==='SETTLEMENT'?'Quyết toán tạm ứng':route.title):route.title;
 return <PageHeading title={title} icon={entry}/>;
}
export function DossierNavigation({path,scope,onNavigate}:{path:string;scope:SessionScope;onNavigate:(to:string)=>void}){
 const m=path.match(/^\/dossiers\/([^/]+)(?:\/([^/]+))?$/);if(!m||m[1]==='new'||!scope.roles.includes('REQUESTER'))return null;
 const base='/dossiers/'+m[1];
 const tabs:RouteTab[]=[{to:base,label:'Thông tin',icon:'file'},{to:base+'/documents',label:'Chứng từ',icon:'folder'},{to:base+'/fields',label:'Xác minh OCR',icon:'clipboard'},{to:base+'/checklist',label:'Danh mục'},{to:base+'/checks',label:'Kiểm tra'},{to:base+'/exports',label:'Xuất hồ sơ'},{to:base+'/viewer',label:'Bằng chứng'},{to:base+'/matching',label:'Đối chiếu'},{to:base+'/reservations',label:'Hạn mức'},{to:base+'/waivers',label:'Ngoại lệ'},{to:base+'/handoffs',label:'Bàn giao'},{to:base+'/payment',label:'Thanh toán'}];
 return <div className="nv-sticky-navigation"><RouteTabs label="Các phân hệ hồ sơ" items={tabs} active={path} onNavigate={onNavigate}/></div>;
}
