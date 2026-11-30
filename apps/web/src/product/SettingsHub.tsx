import {useEffect,useState} from 'react';
import {sessionApi,message} from './sessionApi';
import {navigate} from './DossierPages';
import {employeeSupplierV1} from './reference-packages/employee-supplier-v1';
type Item={id:string;code?:string;state?:string;active?:boolean;compatible?:boolean};
type Result={items:Item[];next_cursor?:string};
type Status={count:number;more:boolean;error?:string;items:Item[]};
const steps=[
 ['policies','1. Chính sách','Tạo chính sách từ tài liệu và quy định đã được xác nhận.','/admin/policies'],
 ['forms','2. Biểu mẫu','Thiết kế các trường nhập và bảng kê.','/admin/forms'],
 ['workflows','3. Quy trình','Xác định các bước kiểm soát và phê duyệt.','/admin/workflows'],
 ['templates','4. Mẫu tài liệu','Đăng ký mẫu Word và Excel đã kiểm tra.','/admin/templates'],
 ['types','5. Loại hồ sơ','Chọn gói HS01–HS04.2 và liên kết các phiên bản.','/admin/dossier-types'],
 ['runtime','6. Ban hành','Người kiểm duyệt độc lập xác nhận và kích hoạt.','/admin/dossier-types/activation']
] as const;
const advanced=[['Quy tắc','/admin/rules'],['Thiết kế bảng kê','/admin/forms/table-preview'],['Mô phỏng quy tắc','/admin/simulation'],['Dữ liệu tham chiếu','/admin/references'],['Tổ chức & phân quyền','/admin/organization'],['Nhật ký kiểm toán','/audit'],['Giám sát vận hành','/ops'],['Đối soát tích hợp','/integration/reconciliation'],['Tính thử tài chính','/financial/preview']];
export function SettingsHub(){
 const [data,setData]=useState<Record<string,Status>>({}),[roles,setRoles]=useState<string[]>([]),[roleError,setRoleError]=useState(''),[revision,refresh]=useState(0);
 useEffect(()=>{const ctrl=new AbortController();setData({});setRoleError('');
 sessionApi<{roles:string[]}>('/v1/session/scope',{signal:ctrl.signal}).then(r=>{if(!ctrl.signal.aborted)setRoles(r.data.roles)}).catch(e=>{if(!ctrl.signal.aborted)setRoleError(message(e))});
 for(const [key] of steps){const request=key==='types'||key==='runtime'?fetch('/product-api/dossier-types'+(key==='runtime'?'/runtime':''),{signal:ctrl.signal,credentials:'same-origin',cache:'no-store',redirect:'error'}).then(async r=>{if(!r.ok)throw Error('Không truy cập được ('+r.status+')');return r.json() as Promise<Result>}):sessionApi<Result>('/v1/'+key+'?limit=50',{signal:ctrl.signal}).then(r=>r.data);
 request.then(r=>{if(!Array.isArray(r.items))throw Error('Danh mục không hợp lệ');if(!ctrl.signal.aborted)setData(prev=>({...prev,[key]:{count:r.items.length,more:!!r.next_cursor,items:r.items}}))}).catch(e=>{if(!ctrl.signal.aborted)setData(prev=>({...prev,[key]:{count:0,more:false,items:[],error:message(e)}}))});
 }return()=>ctrl.abort()},[revision]);
 const admin=roles.includes('POLICY_ADMIN'),checker=roles.includes('FINANCE_APPROVER');
 const active=new Set((data.runtime?.items??[]).filter(t=>t.active&&t.compatible).map(t=>t.code));
 return <section className="nv-settings-hub">
  <div className="nv-card nv-panel"><div className="nv-row"><strong>Cấu hình doanh nghiệp</strong><button className="nv-btn-secondary" onClick={()=>refresh(v=>v+1)}>Làm mới</button></div>
  {roleError&&<p role="alert">{roleError}</p>}
  {!admin&&!checker&&!roleError&&<p role="status">Bạn cần quyền quản trị chính sách hoặc người phê duyệt để cấu hình và ban hành. Quyền được kiểm tra từ máy chủ.</p>}
  <div className="nv-setup-steps">{steps.map(([key,title,desc,to])=>{const st=data[key];return <div className="nv-setup-step" key={key}><div><strong>{title}</strong><p>{desc}</p></div><span className="nv-setup-state">{!st?'Đang tải':st.error?'Không truy cập được':key==='runtime'?active.size+' đã kích hoạt':st.count+(st.more?'+':'')+' mục'}</span><button className="nv-btn-secondary" onClick={()=>navigate(to)}>Mở</button></div>})}</div>
  </div>
  <div className="nv-card nv-panel"><strong>Gói nghiệp vụ Nam Việt · 5 loại hồ sơ</strong><div className="nv-table"><table><thead><tr><th>Mã</th><th>Nghiệp vụ</th><th>Biểu mẫu</th><th>Trạng thái</th></tr></thead><tbody>{employeeSupplierV1.map(p=><tr key={p.code}><td>{p.code}</td><td>{p.name}</td><td>{p.templates.map(t=>t.label.split(' – ')[0]).join(' + ')}</td><td>{!data.runtime?'Đang kiểm tra':data.runtime.error?'Chưa xác định':active.has(p.code)?'Đã kích hoạt':'Chưa kích hoạt'}</td></tr>)}</tbody></table></div><div className="nv-row"><button className="nv-btn" onClick={()=>navigate('/admin/dossier-types')}>Cấu hình gói nghiệp vụ</button><button className="nv-btn-secondary" onClick={()=>navigate('/admin/dossier-types/activation')}>Ban hành cấu hình</button></div></div>
  <div className="nv-card nv-panel"><strong>Cài đặt nâng cao</strong><div className="nv-settings-links">{advanced.map(([label,to])=><button className="nv-btn-secondary" key={to} onClick={()=>navigate(to)}>{label}</button>)}</div></div>
 </section>
}
