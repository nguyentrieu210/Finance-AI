import {Menu,Row,RouteTabs,type RouteTab,type IconName} from '../ui-kit';
import {canOpen,type SessionScope} from './navigation';
const settingsGroups:{label:string;icon:IconName;items:RouteTab[]}[]=[
 {label:'Nghiệp vụ',icon:'dashboard',items:[{to:'/admin/settings',label:'Thiết lập'},{to:'/admin/dossier-types',label:'Loại hồ sơ'},{to:'/admin/dossier-types/documents',label:'Chứng từ cần nộp'}]},
 {label:'Tổ chức',icon:'users',items:[{to:'/admin/organization',label:'Nhân sự & phân quyền'}]},
 {label:'Quy định',icon:'clipboard',items:[{to:'/admin/policies',label:'Quy định tài chính'},{to:'/admin/rules',label:'Điều kiện kiểm tra'}]},
 {label:'Biểu mẫu',icon:'file',items:[{to:'/admin/forms',label:'Biểu mẫu'},{to:'/admin/forms/table-preview',label:'Thiết kế bảng kê'},{to:'/admin/templates',label:'Mẫu Word / Excel'}]},
 {label:'Phê duyệt',icon:'workflow',items:[{to:'/admin/workflows',label:'Luồng xử lý'},{to:'/admin/dossier-types/activation',label:'Kiểm duyệt & kích hoạt'}]},
 {label:'Công cụ quản trị',icon:'settings',items:[{to:'/admin/references',label:'Dữ liệu đối chiếu'},{to:'/admin/simulation',label:'Kiểm thử quy định'},{to:'/financial/preview',label:'Tính thử tài chính'},{to:'/admin/ui-kit',label:'UI Kit'}]}
];
export function SettingsNavigation({path,scope,onNavigate}:{path:string;scope:SessionScope;onNavigate:(to:string)=>void}){
 const groups=settingsGroups.map(g=>({...g,items:g.items.filter(i=>canOpen(i.to,scope))})).filter(g=>g.items.length);
 const match=groups.flatMap(g=>g.items).filter(i=>path===i.to||path.startsWith(i.to+'/')).sort((a,b)=>b.to.length-a.to.length)[0];
 const group=groups.find(g=>g.items.some(i=>i.to===match?.to))??groups[0];
 return <div className="nv-sticky-navigation nv-settings-navigation"><RouteTabs label="Nhóm cài đặt" items={groups.map(g=>({to:g.items[0].to,label:g.label,icon:g.icon}))} active={group?.items[0].to??''} onNavigate={onNavigate}/>{group&&group.items.length>1&&<RouteTabs label="Chức năng cài đặt" items={group.items} active={match?.to??''} onNavigate={onNavigate}/>}</div>;
}
export function DossierNavigation({path,scope,onNavigate}:{path:string;scope:SessionScope;onNavigate:(to:string)=>void}){
 const m=path.match(/^\/dossiers\/([^/]+)(?:\/([^/]+))?$/);if(!m||m[1]==='new'||!scope.roles.includes('REQUESTER')||!m[2])return null;
 const base='/dossiers/'+m[1];
 const tabs:RouteTab[]=[{to:base,label:'Nội dung hồ sơ',icon:'file'},{to:base+'/documents',label:'Chứng từ',icon:'folder'},{to:base+'/checks',label:'Kiểm tra',icon:'clipboard'},{to:base+'/exports',label:'Xuất hồ sơ',icon:'file'}];
 const advanced=[['fields','Xác minh OCR'],['checklist','Danh mục'],['viewer','Bằng chứng'],['matching','Đối chiếu'],['reservations','Hạn mức'],['waivers','Ngoại lệ'],['handoffs','Bàn giao'],['payment','Thanh toán']];
 const reference=new URLSearchParams(window.location.search).get('reference');
 const go=(to:string)=>onNavigate(to+(reference?'?reference='+encodeURIComponent(reference):''));
 return <div className="nv-sticky-navigation"><Row className="justify-between flex-wrap"><RouteTabs label="Điều hướng hồ sơ" items={tabs} active={path} onNavigate={go}/><Menu label="Thao tác khác" items={advanced.map(([slug,label])=>({id:slug,label,action:()=>go(base+'/'+slug)}))}/></Row></div>;
}
