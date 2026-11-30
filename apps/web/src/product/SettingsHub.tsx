import {NamVietBatchRelease} from './NamVietBatchRelease';
import {OriginalTemplateCheck} from './OriginalTemplateCheck';
import {NamVietReference} from './NamVietReference';
import {ConfigurationSource} from './ConfigurationSource';
import {canOpen,type SessionScope} from './navigation';
import {Row,TableFrame} from '../ui-kit';
import {useEffect,useState} from 'react';
import {Button,Panel,Stack,Toolbar,Badge,DataTable,Icon,Alert} from '../ui-kit';
import {sessionApi,message} from './sessionApi';
import {navigate} from './DossierPages';
import {nv2025Drafts} from './reference-packages/nam-viet-2025-drafts';
type Item={id:string;code?:string;state?:string;active?:boolean;compatible?:boolean};
type Result={items:Item[];next_cursor?:string};
type Status={count:number;more:boolean;error?:string;items:Item[]};
const steps=[
 ['policies','Quy định tài chính','Quy định','/admin/policies'],
 ['forms','Biểu mẫu nhập liệu','Biểu mẫu','/admin/forms'],
 ['templates','Mẫu Word / Excel','Tài liệu','/admin/templates'],
 ['workflows','Luồng xử lý','Phê duyệt','/admin/workflows'],
 ['types','Loại hồ sơ','Nghiệp vụ','/admin/dossier-types'],
 ['runtime','Kiểm duyệt & kích hoạt','Ban hành','/admin/dossier-types/activation']
] as const;
const advanced=[['UI Kit dùng chung','/admin/ui-kit'],['Quy tắc','/admin/rules'],['Thiết kế bảng kê','/admin/forms/table-preview'],['Mô phỏng quy tắc','/admin/simulation'],['Dữ liệu tham chiếu','/admin/references'],['Tổ chức & phân quyền','/admin/organization'],['Nhật ký kiểm toán','/audit'],['Giám sát vận hành','/ops'],['Đối soát tích hợp','/integration/reconciliation'],['Tính thử tài chính','/financial/preview']];
export function SettingsHub({scope}:{scope:SessionScope}){
 const [data,setData]=useState<Record<string,Status>>({}),[roles,setRoles]=useState<string[]>([]),[roleError,setRoleError]=useState(''),[revision,refresh]=useState(0);
 useEffect(()=>{const ctrl=new AbortController();setData({});setRoleError('');
 sessionApi<{roles:string[]}>('/v1/session/scope',{signal:ctrl.signal}).then(r=>{if(!ctrl.signal.aborted)setRoles(r.data.roles)}).catch(e=>{if(!ctrl.signal.aborted)setRoleError(message(e))});
 for(const [key,,,to] of steps.filter(step=>canOpen(step[3],scope))){const request=key==='types'||key==='runtime'?fetch('/product-api/dossier-types'+(key==='runtime'?'/runtime?checker=true':''),{signal:ctrl.signal,credentials:'same-origin',cache:'no-store',redirect:'error'}).then(async r=>{if(!r.ok)throw Error('Không truy cập được ('+r.status+')');return r.json() as Promise<Result>}):sessionApi<Result>('/v1/'+key+'?limit=50',{signal:ctrl.signal}).then(r=>r.data);
 request.then(r=>{if(!Array.isArray(r.items))throw Error('Danh mục không hợp lệ');if(!ctrl.signal.aborted)setData(prev=>({...prev,[key]:{count:r.items.length,more:!!(r.next_cursor||(r as Result&{next_after?:string}).next_after),items:r.items}}))}).catch(e=>{if(!ctrl.signal.aborted)setData(prev=>({...prev,[key]:{count:0,more:false,items:[],error:message(e)}}))});
 }return()=>ctrl.abort()},[revision,scope.actor_id,scope.roles.join(",")]);
 const admin=roles.includes('POLICY_ADMIN'),checker=roles.includes('FINANCE_APPROVER');
 const configMissing=['policies','forms','workflows','templates','types'].filter(k=>data[k]&&!data[k].error&&data[k].count===0);
 const active=new Set((data.runtime?.items??[]).filter(t=>t.active&&t.compatible).map(t=>t.code));
 const saved=new Set((data.types?.items??[]).map(t=>t.code));
 const visibleSteps=steps.filter(step=>canOpen(step[3],scope));
 const state=(key:string)=>{const st=data[key];return !st?'Đang tải':st.error?'Không truy cập được':key==='runtime'?active.size+(st.more?'+':'')+' đã kích hoạt':st.count+(st.more?'+':'')+' mục'};
 return <Stack className="nv-settings-hub">
 {(scope.roles.includes('POLICY_ADMIN')||scope.roles.includes('FINANCE_APPROVER'))&&<Panel className="nv-setup-overview">
 <Row className="justify-between"><div className="nv-setup-package"><Icon name="clipboard" size={20}/><strong>Quy trình Nam Việt 2025</strong><Badge>01/08/2025</Badge></div><Button onClick={()=>refresh(v=>v+1)}><Icon name="refresh"/>Làm mới</Button></Row>
 <div className="nv-setup-metrics"><div><span>Loại nghiệp vụ</span><b>19</b></div><div><span>Đã lưu cấu hình</span><b>{data.types&&!data.types.error?saved.size+(data.types.more?'+':''):'—'}</b></div><div><span>Đã kích hoạt</span><b>{data.runtime&&!data.runtime.error?active.size+(data.runtime.more?'+':''):'—'}</b></div></div>
 <Row className="flex-wrap">{admin&&<Button variant="primary" onClick={()=>navigate('/admin/dossier-types')}>Cấu hình nghiệp vụ</Button>}{canOpen('/admin/dossier-types/activation',scope)&&<Button onClick={()=>navigate('/admin/dossier-types/activation')}>Kiểm duyệt & kích hoạt</Button>}</Row>
 {roleError&&<Alert tone="danger">{roleError}</Alert>}
 </Panel>}
 <Panel><Row className="justify-between"><strong>Thiết lập doanh nghiệp</strong>{canOpen('/admin/organization',scope)&&<Button onClick={()=>navigate('/admin/organization')}>Nhân sự & phân quyền</Button>}</Row>
 {admin&&configMissing.includes('policies')&&<Alert tone="warning">Chưa có quy định được lưu. Nạp bản nháp từ quy trình 2025 và chọn tài liệu đã ký trước khi ban hành.</Alert>}
 <div className="nv-setup-list">{visibleSteps.map(([key,title,,to],i)=><div key={key} className="nv-setup-line"><span className="nv-setup-number">{i+1}</span><strong>{title}</strong><Badge tone={!data[key]?'neutral':data[key].error?'danger':data[key].count?'success':'warning'}>{state(key)}</Badge><Button onClick={()=>navigate(to)}>Thiết lập</Button></div>)}</div>
 </Panel>
 <NamVietBatchRelease scope={scope} onRefresh={()=>refresh(v=>v+1)}/>
 {admin&&<OriginalTemplateCheck/>}<ConfigurationSource scope={scope}/>
 {(scope.roles.includes('POLICY_ADMIN')||scope.roles.includes('FINANCE_APPROVER'))&&<NamVietReference canConfigure={admin}/>}
 {(admin||checker)&&<Panel><Row className="justify-between"><strong>Danh mục nghiệp vụ · PL01</strong>{admin&&<Button onClick={()=>navigate('/admin/dossier-types')}>Xem tất cả</Button>}</Row><DataTable rows={nv2025Drafts} rowKey={r=>r.code} columns={[{key:'code',label:'Mục PL01',cell:r=>r.source},{key:'name',label:'Nghiệp vụ',cell:r=>r.name},{key:'forms',label:'Biểu mẫu',cell:r=>r.forms},{key:'state',label:'Trạng thái',cell:r=><Badge tone={active.has(r.code)?'success':'neutral'}>{active.has(r.code)?'Đã kích hoạt':saved.has(r.code)?'Đã lưu cấu hình':data.types&&!data.types.error&&!data.types.more?'Mẫu chưa lưu':'Tham chiếu'}</Badge>},...(admin?[{key:'action',label:'Thao tác',cell:(r:typeof nv2025Drafts[number])=><Button onClick={()=>navigate('/admin/dossier-types?preset='+encodeURIComponent(r.code))}>Cấu hình</Button>} ]:[])]}/></Panel>}
 <Panel><details><summary>Công cụ quản trị và vận hành</summary><div className="nv-settings-links">{advanced.filter(([,to])=>canOpen(to,scope)).map(([label,to])=><Button key={to} onClick={()=>navigate(to)}>{label}</Button>)}</div></details></Panel>
 </Stack>
}
