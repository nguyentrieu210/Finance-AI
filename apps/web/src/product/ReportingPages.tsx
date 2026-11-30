import {DashboardHero,Dialog,KpiCard,DashboardSection,DashboardLink,StatusDonut,ActivityBars,MetricBars,Badge,Icon,Toolbar,EmptyState,Loading,Alert,DataTable,NavLink,type ChartPart,type DashboardTone,type IconName} from '../ui-kit';
import {Panel,Row,TableFrame} from '../ui-kit';
import {Button,Input,Select,DataGrid,Pagination,CompactCode} from '../ui-kit';
import {useEffect,useState} from 'react';
import type {components,operations} from '../generated/api';
import {sessionApi,query,message} from './sessionApi';
import {navigate} from './DossierPages';
type S=components['schemas'];type Scope=operations['getSessionScope']['responses'][200]['content']['application/json'];
type Page<T>={items:T[];next_cursor?:string};
function usePage<T>(path:string|null){const [data,setData]=useState<Page<T>>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[rev,setRev]=useState(0);
 useEffect(()=>{setData(undefined);setError('');if(!path){setBusy(false);return}const c=new AbortController();setBusy(true);sessionApi<Page<T>>(path,{signal:c.signal}).then(r=>{if(!c.signal.aborted)setData(r.data)}).catch(e=>{if(!c.signal.aborted)setError(message(e))}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort()},[path,rev]);return {data,busy,error,reload:()=>setRev(v=>v+1)}}
const labels:Record<string,string>={'dossiers.total':'Tổng hồ sơ','dossiers.draft':'Nháp','dossiers.processing':'Đang xử lý','dossiers.needs_input':'Cần bổ sung','dossiers.reviewable':'Có thể kiểm soát','dossiers.ready':'Sẵn sàng','dossiers.exported':'Đã xuất','dossiers.handed_off':'Đã bàn giao','dossiers.accounting_review':'Kế toán kiểm soát','dossiers.accepted_current':'Đã chấp nhận','dossiers.returned_current':'Trả lại','dossiers.cancelled':'Đã hủy','reviews.accepted_verified':'Lượt chấp nhận có xác minh','reviews.first_pass_accepted':'Chấp nhận lần đầu','reviews.accepted_history_unknown':'Lịch sử chưa xác định','reviews.returned_cases_recorded':'Hồ sơ từng trả lại','queue.pending_cases':'Hồ sơ đang chờ'};
const stateLabels:Record<string,string>={DRAFT:'Nháp',PROCESSING:'Đang xử lý',NEEDS_INPUT:'Cần bổ sung',REVIEWABLE:'Có thể kiểm soát',READY:'Sẵn sàng',EXPORTED:'Đã xuất',HANDED_OFF:'Đã bàn giao',ACCOUNTING_REVIEW:'Kế toán kiểm soát',ACCEPTED:'Đã chấp nhận',RETURNED:'Trả lại',CANCELLED:'Đã hủy'};
const dayKey=(date:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
const dateTime=(value:string)=>new Date(value).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
const numberValue=(m:S['Metric']|undefined)=>m&&/^\d+$/.test(m.value)&&Number.isSafeInteger(Number(m.value))?Number(m.value):undefined;
const dashboardStates=['dossiers.draft','dossiers.processing','dossiers.needs_input','dossiers.reviewable','dossiers.ready','dossiers.exported','dossiers.handed_off','dossiers.accounting_review','dossiers.accepted_current','dossiers.returned_current','dossiers.cancelled'];
export function ReportingDashboard(){
 const [scope,setScope]=useState<Scope>(),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[metricModal,setMetricModal]=useState(false);
 useEffect(()=>{const c=new AbortController();setError('');sessionApi<Scope>('/v1/session/scope',{signal:c.signal}).then(r=>{if(!c.signal.aborted)setScope(r.data)}).catch(e=>{if(!c.signal.aborted)setError(message(e))});return()=>c.abort()},[refresh]);
 const requester=scope?.roles.includes('REQUESTER'),accountant=scope?.roles.includes('ACCOUNTANT');
 const metrics=usePage<S['Metric']>(requester?'/v1/dashboard?limit=100':null),recent=usePage<S['Dossier']>(requester?'/v1/dossiers?limit=50':null),queue=usePage<S['Dossier']>(accountant?'/v1/review/queue?limit=20':null);
 const all=metrics.data?.items??[],find=(k:string)=>all.find(m=>m.name===k),count=(k:string)=>numberValue(find(k)),total=count('dossiers.total');
 const featured:{key:string;icon:IconName;tone:DashboardTone}[]=[{key:'dossiers.total',icon:'folder',tone:'brand'},{key:'dossiers.needs_input',icon:'clipboard',tone:'warning'},{key:'queue.pending_cases',icon:'hourglass',tone:'brand'},{key:'dossiers.accepted_current',icon:'check',tone:'success'}];
 const available=dashboardStates.every(k=>count(k)!==undefined);
 const groups:{label:string;keys:string[];tone:DashboardTone}[]=[{label:'Nháp',keys:['dossiers.draft'],tone:'neutral'},{label:'Đang xử lý',keys:['dossiers.processing','dossiers.reviewable','dossiers.ready','dossiers.exported','dossiers.handed_off','dossiers.accounting_review'],tone:'brand'},{label:'Cần bổ sung',keys:['dossiers.needs_input','dossiers.returned_current'],tone:'warning'},{label:'Đã chấp nhận',keys:['dossiers.accepted_current'],tone:'success'},{label:'Đã hủy',keys:['dossiers.cancelled'],tone:'info'}];
 const parts:ChartPart[]=available?groups.map(g=>({label:g.label,tone:g.tone,value:g.keys.reduce((n,k)=>n+(count(k)??0),0)})):[];
 const metricBars:ChartPart[]=['dossiers.total',...dashboardStates].flatMap(k=>{const value=count(k);return value===undefined?[]:[{label:labels[k]??k,value,tone:(k==='dossiers.accepted_current'?'success':k==='dossiers.needs_input'?'warning':'brand') as DashboardTone}]});
 const recentRows=[...(recent.data?.items??[])].sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
 const queueRows=[...(queue.data?.items??[])].sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
 const days=Array.from({length:7},(_,i)=>new Date(Date.now()-(6-i)*86400000)).map(d=>({key:dayKey(d),label:d.toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit'})}));
 const points=days.map(d=>({label:d.label,value:recentRows.filter(r=>dayKey(new Date(r.updated_at))===d.key).length}));
 const statusBadge=(status:string)=><Badge tone={status==='ACCEPTED'?'success':status==='NEEDS_INPUT'||status==='RETURNED'?'warning':status==='CANCELLED'?'danger':status==='DRAFT'?'neutral':'info'}>{stateLabels[status]??status}</Badge>;
 const listTable=(rows:S['Dossier'][],review:boolean)=> <DataTable rows={rows.slice(0,5)} rowKey={d=>d.id} columns={[{key:'code',label:'Mã hồ sơ',cell:d=><NavLink to={(review?'/review/':'/dossiers/')+d.id} onNavigate={navigate}><CompactCode value={d.code}/></NavLink>},{key:'state',label:'Trạng thái',cell:d=>statusBadge(d.status)},{key:'date',label:'Cập nhật',cell:d=>dateTime(d.updated_at)},{key:'action',label:'Thao tác',cell:d=><Button variant="ghost" onClick={()=>navigate((review?'/review/':'/dossiers/')+d.id)}>Chi tiết</Button>}]} empty="Không có hồ sơ trong phạm vi."/>;
 return <div className="nv-dashboard">
  <DashboardHero title="Payment & Advanced NV" subtitle="Quản lý tập trung hồ sơ thanh toán, tạm ứng và quyết toán. Theo dõi tiến độ, kiểm soát và phê duyệt trên cùng một hệ thống." actions={<><Button onClick={()=>{setRefresh(x=>x+1);metrics.reload();recent.reload();queue.reload()}}><Icon name="refresh"/>Làm mới</Button>{scope?.can_create_dossier&&<Button variant="primary" onClick={()=>navigate('/dossiers/new')}><Icon name="plus"/>Tạo hồ sơ</Button>}<Button onClick={()=>navigate('/finance/command-queue')}><Icon name="users"/>Hồ sơ được cấp quyền</Button></>}/>
  {error&&<Alert tone="danger">{error}</Alert>}{metrics.error&&<Alert tone="danger">{metrics.error}</Alert>}
  <div className="nv-dash-kpis">{featured.map(f=>{const m=find(f.key);return <KpiCard key={f.key} label={labels[f.key]} value={m?.value??'—'} subtitle={m?'Cập nhật: '+dateTime(m.as_of):metrics.busy?'Đang tải…':'Chưa có dữ liệu'} icon={f.icon} tone={f.tone}/>})}</div>
  <div className="nv-dash-middle">
   <DashboardSection title="Hồ sơ cập nhật theo ngày" icon="chart" action={<Badge>7 ngày qua</Badge>}>{!requester?<EmptyState title="Chưa có quyền xem danh sách hồ sơ"/>:recent.error?<Alert tone="danger">{recent.error}</Alert>:recent.busy?<Loading/>:recent.data?<><ActivityBars points={points}/><small className="nv-dash-note">Ngày cập nhật gần nhất của {recentRows.length} hồ sơ trong trang hiện tại{recent.data.next_cursor?' (còn trang tiếp)':''}. Không phải lịch sử phát sinh toàn hệ thống.</small></>:<EmptyState title="Chưa có dữ liệu"/>}</DashboardSection>
   <DashboardSection title="Phân bố trạng thái" icon="donut">{metrics.busy?<Loading/>:available&&total!==undefined?<StatusDonut parts={parts} total={total}/>:<EmptyState title="Chưa đủ chỉ tiêu trạng thái"/>}</DashboardSection>
   <DashboardSection title="Hàng chờ kiểm soát" icon="clipboard" action={accountant&&queue.data?<Badge tone="warning">{queueRows.length}{queue.data.next_cursor?'+':''}</Badge>:undefined}>{!accountant?<EmptyState title="Không thuộc quyền kiểm soát"/>:queue.error?<Alert tone="danger">{queue.error}</Alert>:queue.busy?<Loading/>:queue.data?<><div className="nv-dash-queue">{queueRows.slice(0,4).map(d=><NavLink key={d.id} to={'/review/'+d.id} onNavigate={navigate} className="nv-dash-queue-item"><span><Icon name="file"/></span><span><strong>{d.code}</strong><small>{stateLabels[d.status]??d.status}</small></span></NavLink>)}{!queueRows.length&&<EmptyState title="Không có hồ sơ chờ kiểm soát"/>}</div><Toolbar className="justify-end mt-auto"><DashboardLink onClick={()=>navigate('/review')}>Xem tất cả</DashboardLink></Toolbar></>:<EmptyState title="Chưa có dữ liệu"/>}</DashboardSection>
  </div>
  <div className="nv-dash-bottom">
   <DashboardSection title="Hồ sơ cập nhật gần đây" icon="file" className="nv-dash-recent" action={requester?<DashboardLink onClick={()=>navigate('/dossiers')}>Xem tất cả</DashboardLink>:undefined}>{!requester?<EmptyState title="Không thuộc quyền xem hồ sơ"/>:recent.error?<Alert tone="danger">{recent.error}</Alert>:recent.busy?<Loading/>:recent.data?listTable(recentRows,false):<EmptyState title="Chưa có dữ liệu"/>}<small className="nv-dash-note">Tối đa 5 hồ sơ từ trang hiện tại.</small></DashboardSection>
   <DashboardSection title="Chỉ tiêu hệ thống" icon="target" action={all.length>0?<DashboardLink onClick={()=>setMetricModal(true)}>Xem chi tiết</DashboardLink>:undefined}>{metrics.busy?<Loading/>:total!==undefined?<MetricBars items={metricBars.slice(0,5)} total={total}/>:<EmptyState title="Chưa có chỉ tiêu"/>}<Dialog open={metricModal&&all.length>0} onClose={()=>setMetricModal(false)} title="Chi tiết chỉ tiêu hệ thống" size="wide" footer={<Button onClick={()=>setMetricModal(false)}>Đóng</Button>}><DataTable rows={all} rowKey={m=>m.name} columns={[{key:'name',label:'Chỉ tiêu',cell:m=>labels[m.name]??m.name},{key:'value',label:'Giá trị',cell:m=>m.value,align:'right'},{key:'denom',label:'Mẫu số',cell:m=>m.denominator??'—'},{key:'unit',label:'Đơn vị',cell:m=>m.unit},{key:'date',label:'Cập nhật',cell:m=>dateTime(m.as_of)}]}/></Dialog></DashboardSection>
  </div>
 </div>
}
export function AuditPage(){
 const [cursor,setCursor]=useState(''),[action,setAction]=useState(''),[detail,setDetail]=useState<S['Audit']>();
 const p=usePage<S['Audit']>(query('/v1/audit',{limit:'50',cursor})),rows=p.data?.items??[];
 const visible=rows.filter(r=>!action||r.action===action);
 const cell=(value:string)=><span className="nv-grid-cell-text" title={value}>{value}</span>;
 return <Panel>{p.error&&<Alert tone="danger">{p.error}</Alert>}<DataGrid<S['Audit']> rows={visible} rowKey={r=>r.id} busy={p.busy} empty={p.error?'Không tải được nhật ký.':'Không có sự kiện phù hợp trong trang.'}
 filters={<label>Thao tác<Select aria-label="Lọc thao tác" value={action} onChange={e=>setAction(e.target.value)}><option value="">Tất cả</option>{[...new Set(rows.map(r=>r.action))].map(a=><option key={a}>{a}</option>)}</Select></label>}
 actions={<Button onClick={p.reload} disabled={p.busy}><Icon name="refresh"/>Làm mới</Button>}
 columns={[
 {key:'date',label:'Thời điểm',width:160,cell:r=>cell(dateTime(r.occurred_at)),sortValue:r=>r.occurred_at,searchValue:r=>dateTime(r.occurred_at)},
 {key:'action',label:'Hành động',width:175,cell:r=>cell(r.action),sortValue:r=>r.action,searchValue:r=>r.action},
 {key:'actor',label:'Người thực hiện',width:200,cell:r=>cell(r.actor_id),searchValue:r=>r.actor_id},
 {key:'resource',label:'Đối tượng',width:240,cell:r=>cell(r.resource_id),searchValue:r=>r.resource_id},
 {key:'correlation',label:'Mã liên hệ',width:180,cell:r=>cell(r.correlation_id),searchValue:r=>r.correlation_id},
 {key:'detail',label:'Chi tiết',width:85,cell:r=><Button onClick={()=>setDetail(r)}>Chi tiết</Button>}
 ]}/><Pagination previous={!!cursor} next={!!p.data?.next_cursor} busy={p.busy} onPrevious={()=>{setCursor('');setAction('');setDetail(undefined)}} onNext={()=>{setCursor(p.data?.next_cursor??'');setAction('');setDetail(undefined)}}/>
 <Dialog open={!!detail} onClose={()=>setDetail(undefined)} title="Biên nhận sự kiện (chỉ đọc)" size="wide" footer={<Button onClick={()=>setDetail(undefined)}>Đóng</Button>}>{detail&&<dl><dt>ID sự kiện</dt><dd>{detail.id}</dd><dt>Thời điểm</dt><dd>{dateTime(detail.occurred_at)}</dd><dt>Hành động</dt><dd>{detail.action}</dd><dt>Người thực hiện</dt><dd>{detail.actor_id}</dd><dt>Đối tượng</dt><dd>{detail.resource_id}</dd><dt>Correlation ID</dt><dd>{detail.correlation_id}</dd><dt>Digest</dt><dd className="break-all">{detail.digest}</dd></dl>}</Dialog></Panel>
}
