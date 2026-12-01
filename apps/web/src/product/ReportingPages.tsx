import {DashboardHero,KpiCard,ActivityBars,StatusDonut,MetricBars,Dialog,DashboardSection,DashboardLink,Badge,Icon,Toolbar,Loading,Alert,DataTable,NavLink,type ChartPart,type DashboardTone,type IconName} from '../ui-kit';
import {Panel} from '../ui-kit';
import {Button,Select,DataGrid,Pagination,CompactCode} from '../ui-kit';
import {useEffect,useState} from 'react';
import type {components,operations} from '../generated/api';
import {sessionApi,query,message,ApiError} from './sessionApi';
import {navigate} from './DossierPages';
import {canOpen} from './navigation';
type S=components['schemas'];type Scope=operations['getSessionScope']['responses'][200]['content']['application/json'];
type Page<T>={items:T[];next_cursor?:string};
function usePage<T>(path:string|null){const [data,setData]=useState<Page<T>>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),[rev,setRev]=useState(0);
 useEffect(()=>{setData(undefined);setError('');if(!path){setBusy(false);return}const c=new AbortController();setBusy(true);sessionApi<Page<T>>(path,{signal:c.signal}).then(r=>{if(!Array.isArray(r.data.items))throw Error('Không đọc được danh sách. Vui lòng thử lại.');if(!c.signal.aborted)setData(r.data)}).catch(e=>{if(!c.signal.aborted)setError(message(e))}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort()},[path,rev]);return {data,busy,error,reload:()=>setRev(v=>v+1)}}
const labels:Record<string,string>={'dossiers.total':'Tổng hồ sơ','dossiers.draft':'Đang lập','dossiers.processing':'Đang xử lý','dossiers.needs_input':'Cần bổ sung','dossiers.reviewable':'Có thể kiểm soát','dossiers.ready':'Sẵn sàng','dossiers.exported':'Đã xuất','dossiers.handed_off':'Đã bàn giao','dossiers.accounting_review':'Kế toán kiểm soát','dossiers.accepted_current':'Đã chấp nhận','dossiers.returned_current':'Bị trả lại','dossiers.cancelled':'Đã hủy','reviews.accepted_verified':'Lượt chấp nhận có xác minh','reviews.first_pass_accepted':'Chấp nhận lần đầu','reviews.accepted_history_unknown':'Lịch sử chưa xác định','reviews.returned_cases_recorded':'Hồ sơ từng trả lại','queue.pending_cases':'Hồ sơ đang chờ'};
const stateLabels:Record<string,string>={DRAFT:'Đang lập',PROCESSING:'Đang xử lý',NEEDS_INPUT:'Cần bổ sung',REVIEWABLE:'Có thể kiểm soát',READY:'Sẵn sàng',EXPORTED:'Đã xuất',HANDED_OFF:'Đã bàn giao',ACCOUNTING_REVIEW:'Kế toán kiểm soát',ACCEPTED:'Đã chấp nhận',RETURNED:'Bị trả lại',CANCELLED:'Đã hủy'};
const dayKey=(date:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
const dateTime=(value:string)=>new Date(value).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
const numberValue=(m:S['Metric']|undefined)=>m?.unit==='case'&&/^\d+$/.test(m.value)&&Number.isSafeInteger(Number(m.value))?Number(m.value):undefined;
const dashboardStates=['dossiers.draft','dossiers.processing','dossiers.needs_input','dossiers.reviewable','dossiers.ready','dossiers.exported','dossiers.handed_off','dossiers.accounting_review','dossiers.accepted_current','dossiers.returned_current','dossiers.cancelled'];
type ApprovalPreview={dossier_id:string;code:string;type_name:string;amount:string;currency:string;stage_name:string};
function useApprovalPreview(enabled:boolean,revision:number){
 const [data,setData]=useState<{items:ApprovalPreview[];next_after?:string|null}>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{setData(undefined);setError('');if(!enabled){setBusy(false);return}const c=new AbortController();setBusy(true);
  void fetch('/product-api/approvals?limit=5',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:c.signal}).then(async r=>{
   if(!r.ok)throw new ApiError(r.status);const page=await r.json() as {items:ApprovalPreview[];next_after?:string|null};if(!Array.isArray(page.items))throw Error('Không đọc được danh sách chờ phê duyệt.');if(!c.signal.aborted)setData(page);
  }).catch(e=>{if(!c.signal.aborted)setError(message(e))}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort();
 },[enabled,revision]);return {data,busy,error};
}
export function ReportingDashboard(){
 const [scope,setScope]=useState<Scope>(),[error,setError]=useState(''),[refresh,setRefresh]=useState(0),[metricModal,setMetricModal]=useState(false);
 useEffect(()=>{const c=new AbortController();setError('');setScope(undefined);sessionApi<Scope>('/v1/session/scope',{signal:c.signal}).then(r=>{if(!c.signal.aborted)setScope(r.data)}).catch(e=>{if(!c.signal.aborted)setError(message(e))});return()=>c.abort()},[refresh]);
 const requester=!!scope?.roles.includes('REQUESTER'),accountant=!!scope?.roles.includes('ACCOUNTANT'),approver=!!scope?.roles.includes('FINANCE_APPROVER');
 const metrics=usePage<S['Metric']>(requester?'/v1/dashboard?limit=100':null),recent=usePage<S['Dossier']>(requester?'/v1/dossiers?limit=50':null),queue=usePage<S['Dossier']>(accountant?'/v1/review/queue?limit=5':null),approvals=useApprovalPreview(approver,refresh);
 const all=metrics.data?.items??[],find=(key:string)=>all.find(m=>m.name===key);
 const count=(key:string)=>numberValue(find(key));
 const total=count('dossiers.total');
 const featured:{key:string;icon:IconName;tone:DashboardTone}[]=[
  {key:'dossiers.total',icon:'folder',tone:'brand'},
  {key:'dossiers.needs_input',icon:'clipboard',tone:'warning'},
  {key:'dossiers.draft',icon:'file',tone:'neutral'},
  {key:'dossiers.accepted_current',icon:'check',tone:'success'}
 ];
 const available=dashboardStates.every(key=>count(key)!==undefined);
 const groups:{label:string;keys:string[];tone:DashboardTone}[]=[
  {label:'Đang lập',keys:['dossiers.draft'],tone:'neutral'},
  {label:'Đang xử lý',keys:['dossiers.processing','dossiers.reviewable','dossiers.ready','dossiers.exported','dossiers.handed_off','dossiers.accounting_review'],tone:'brand'},
  {label:'Cần bổ sung',keys:['dossiers.needs_input','dossiers.returned_current'],tone:'warning'},
  {label:'Đã chấp nhận',keys:['dossiers.accepted_current'],tone:'success'},
  {label:'Đã hủy',keys:['dossiers.cancelled'],tone:'info'}
 ];
 const parts:ChartPart[]=available?groups.map(group=>({label:group.label,tone:group.tone,value:group.keys.reduce((sum,key)=>sum+(count(key)??0),0)})):[];
 const metricBars:ChartPart[]=['dossiers.total',...dashboardStates].flatMap(key=>{const value=count(key);return value===undefined?[]:[{label:labels[key]??key,value,tone:(key==='dossiers.accepted_current'?'success':key==='dossiers.needs_input'?'warning':'brand') as DashboardTone}]});
 const recentRows=[...(recent.data?.items??[])].sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
 const days=Array.from({length:7},(_,index)=>new Date(Date.now()-(6-index)*86400000)).map(date=>({key:dayKey(date),label:date.toLocaleDateString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit'})}));
 const points=days.map(day=>({label:day.label,value:recentRows.filter(dossier=>dayKey(new Date(dossier.updated_at))===day.key).length}));
 const tasks:{key:string;to:string;hint:string;icon:IconName;tone:DashboardTone}[]=[
  {key:'dossiers.needs_input',to:'/dossiers?status=NEEDS_INPUT',hint:'Bổ sung theo yêu cầu',icon:'clipboard',tone:'warning'},
  {key:'dossiers.returned_current',to:'/dossiers?status=RETURNED',hint:'Xem lý do và xử lý lại',icon:'receipt',tone:'warning'},
  {key:'dossiers.draft',to:'/dossiers?status=DRAFT',hint:'Tiếp tục hồ sơ đang lập',icon:'file',tone:'brand'},
  {key:'dossiers.total',to:'/dossiers',hint:'Xem toàn bộ hồ sơ của tôi',icon:'folder',tone:'neutral'}
 ];
 const statusBadge=(status:string)=><Badge tone={status==='ACCEPTED'?'success':status==='NEEDS_INPUT'||status==='RETURNED'?'warning':status==='CANCELLED'?'danger':status==='DRAFT'?'neutral':'info'}>{stateLabels[status]??status}</Badge>;
 const nextAction=(d:S['Dossier'],review:boolean)=>review?'Kiểm soát':d.status==='DRAFT'?'Tiếp tục lập':d.status==='NEEDS_INPUT'?'Bổ sung':d.status==='RETURNED'?'Xem lý do trả lại':'Xem hồ sơ';
 const listTable=(rows:S['Dossier'][],review:boolean)=><div className="nv-dashboard-records"><div className="nv-dashboard-record-table"><DataTable rows={rows} rowKey={d=>d.id} columns={[
  {key:'code',label:'Mã hồ sơ',cell:d=><NavLink to={(review?'/review/':'/dossiers/')+d.id} onNavigate={navigate}><CompactCode value={d.code}/></NavLink>},
  {key:'kind',label:'Nghiệp vụ',cell:d=>({PAYMENT:'Thanh toán',ADVANCE:'Tạm ứng',SETTLEMENT:'Quyết toán tạm ứng'}[d.kind])},
  {key:'state',label:'Trạng thái',cell:d=>statusBadge(d.status)},
  {key:'date',label:'Cập nhật',cell:d=>dateTime(d.updated_at)},
  {key:'action',label:'Việc tiếp theo',cell:d=><Button onClick={()=>navigate((review?'/review/':'/dossiers/')+d.id)}>{nextAction(d,review)}</Button>}
 ]} empty={review?'Không có hồ sơ chờ kiểm soát trong danh sách này.':scope?.can_create_dossier?'Chưa có hồ sơ. Chọn Tạo hồ sơ để bắt đầu.':'Chưa có hồ sơ trong phạm vi được cấp quyền.'}/></div>
 <div className="nv-dashboard-record-cards">{rows.map(d=><article key={d.id} className="nv-dashboard-record">
  <div className="nv-dashboard-record-head"><NavLink to={(review?'/review/':'/dossiers/')+d.id} onNavigate={navigate}><CompactCode value={d.code}/></NavLink>{statusBadge(d.status)}</div>
  <small>{({PAYMENT:'Thanh toán',ADVANCE:'Tạm ứng',SETTLEMENT:'Quyết toán tạm ứng'}[d.kind])} · {dateTime(d.updated_at)}</small>
  <Button onClick={()=>navigate((review?'/review/':'/dossiers/')+d.id)}>{nextAction(d,review)}</Button>
 </article>)}{!rows.length&&<p>{review?'Không có hồ sơ chờ kiểm soát trong danh sách này.':scope?.can_create_dossier?'Chưa có hồ sơ. Chọn Tạo hồ sơ để bắt đầu.':'Chưa có hồ sơ trong phạm vi được cấp quyền.'}</p>}</div></div>;
 const work=[{to:'/dossiers/new',label:'Tạo hồ sơ',icon:'plus'},{to:'/approvals',label:'Chờ phê duyệt',icon:'check'},{to:'/review',label:'Chờ kiểm soát',icon:'clipboard'},{to:'/finance/command-queue',label:'Hồ sơ cần xử lý',icon:'folder'},{to:'/admin/settings',label:'Cài đặt',icon:'settings'}].filter(x=>canOpen(x.to,scope));
 const reload=()=>{setRefresh(v=>v+1);metrics.reload();recent.reload();queue.reload()};
 if(!scope)return <Panel>{error?<><Alert tone="danger">{error}</Alert><Button onClick={reload}>Thử tải lại</Button></>:<Loading label="Đang tải công việc của bạn…"/>}</Panel>;
 return <div className="nv-dashboard">
  <DashboardHero title="Payment & Advanced NV" subtitle="Quản lý tập trung hồ sơ thanh toán, tạm ứng và quyết toán. Theo dõi tiến độ, kiểm soát và phê duyệt trên cùng một hệ thống."/>
  <Toolbar className="nv-dashboard-toolbar" aria-label="Thao tác công việc">
   {work.map((action,index)=><Button key={action.to} variant={index===0?'primary':'secondary'} onClick={()=>navigate(action.to)}><Icon name={action.icon as IconName}/>{action.label}</Button>)}
   <Button className="nv-dashboard-refresh" disabled={metrics.busy||recent.busy||queue.busy||approvals.busy} onClick={reload}><Icon name="refresh"/>Làm mới</Button>
  </Toolbar>
  {!work.length&&<Alert tone="info">Tài khoản chưa có công việc được phân quyền. Liên hệ quản trị viên để được phân công.</Alert>}
  {requester&&<>
   {metrics.error&&<Alert tone="danger">Chưa tải được số lượng hồ sơ. {metrics.error}</Alert>}
   <div className="nv-dashboard-tasks" aria-label="Việc cần làm với hồ sơ của tôi">{tasks.map(task=>{
    const metric=find(task.key),value=numberValue(metric),shown=value===undefined?'—':value.toLocaleString('vi-VN');
    return <NavLink key={task.key} to={task.to} onNavigate={navigate} className={'nv-task-card nv-dash-tone-'+task.tone} label={labels[task.key]+': '+(value===undefined?'Chưa có số liệu':shown+' hồ sơ')}>
     <span className="nv-task-title"><Icon name={task.icon} size={16}/>{labels[task.key]}</span><strong>{shown}</strong>
     <span className="nv-task-next">{value===undefined?(metrics.busy?'Đang tải số liệu…':'Chưa có số liệu'):task.hint}<Icon name="arrowRight" size={14}/></span>
    </NavLink>;
   })}</div>
  </>}
  {requester&&<>
   <div className="nv-dash-kpis" aria-label="Chỉ tiêu tổng quan">{featured.map(item=>{const metric=find(item.key);return <KpiCard key={item.key} label={labels[item.key]} value={metric?.unit==='case'?metric.value:'—'} subtitle={metric?.unit==='case'?'Cập nhật: '+dateTime(metric.as_of):metrics.busy?'Đang tải…':'Chưa có dữ liệu xác nhận'} icon={item.icon} tone={item.tone}/>})}</div>
   <div className="nv-dash-middle">
    <DashboardSection title="Hồ sơ cập nhật theo ngày" icon="chart" action={<Badge>7 ngày qua</Badge>}>
     {recent.error?<Alert tone="danger">{recent.error}</Alert>:recent.busy||!recent.data?<Loading/>:<><ActivityBars points={points}/><small className="nv-dash-note">Ngày cập nhật gần nhất của {recentRows.length} hồ sơ trong trang hiện tại{recent.data.next_cursor?' (còn trang tiếp)':''}. Không phải lịch sử toàn hệ thống.</small></>}
    </DashboardSection>
    <DashboardSection title="Phân bố trạng thái" icon="donut">
     {metrics.busy?<Loading/>:available&&total!==undefined?<StatusDonut parts={parts} total={total}/>:<p className="nv-dash-note">Chưa đủ chỉ tiêu trạng thái được máy chủ xác nhận.</p>}
    </DashboardSection>
    <DashboardSection title="Chỉ tiêu hệ thống" icon="target" action={all.length>0?<DashboardLink onClick={()=>setMetricModal(true)}>Xem chi tiết</DashboardLink>:undefined}>
     {metrics.busy?<Loading/>:total!==undefined?<MetricBars items={metricBars.slice(0,5)} total={total}/>:<p className="nv-dash-note">Chưa có chỉ tiêu xác nhận.</p>}
    </DashboardSection>
   </div>
  </>}
  {accountant&&<DashboardSection title="Hồ sơ chờ kiểm soát" icon="clipboard" action={<DashboardLink onClick={()=>navigate('/review')}>Mở danh sách</DashboardLink>}>
   {queue.error?<Alert tone="danger">{queue.error}</Alert>:queue.busy||!queue.data?<Loading/>:listTable(queue.data.items,true)}
   {queue.data?.next_cursor&&<small className="nv-dash-note">Đang hiển thị {queue.data.items.length} hồ sơ; mở danh sách để xem tiếp.</small>}
  </DashboardSection>}
  {approver&&<DashboardSection title="Hồ sơ chờ phê duyệt" icon="check" action={<DashboardLink onClick={()=>navigate('/approvals')}>Mở hàng chờ</DashboardLink>}>
   {approvals.error?<Alert tone="danger">{approvals.error}</Alert>:approvals.busy||!approvals.data?<Loading/>:<DataTable rows={approvals.data.items} rowKey={d=>d.dossier_id} columns={[
    {key:'code',label:'Mã hồ sơ',cell:d=><CompactCode value={d.code}/>},{key:'kind',label:'Nghiệp vụ',cell:d=>d.type_name},{key:'amount',label:'Giá trị xét duyệt',cell:d=>d.amount+' '+d.currency},{key:'stage',label:'Cấp phê duyệt',cell:d=>d.stage_name}
   ]} empty="Không có hồ sơ thuộc quyền duyệt trong danh sách này."/>}
   {approvals.data?.next_after&&<small className="nv-dash-note">Danh sách còn trang tiếp; mở hàng chờ để xem đầy đủ.</small>}
  </DashboardSection>}
  {requester&&<>
   <DashboardSection title="Hồ sơ cập nhật gần đây" icon="file" className="nv-dash-recent" action={<DashboardLink onClick={()=>navigate('/dossiers')}>Xem tất cả</DashboardLink>}>
    {recent.error?<Alert tone="danger">{recent.error}</Alert>:recent.busy||!recent.data?<Loading/>:listTable(recent.data.items,false)}
    {recent.data?.next_cursor&&<small className="nv-dash-note">Đang hiển thị {recent.data.items.length} hồ sơ; mở danh sách để xem tiếp.</small>}
   </DashboardSection>
   <Toolbar className="nv-dashboard-foot"><small className="nv-dash-note">{find('dossiers.total')?'Số liệu hồ sơ của tôi · '+dateTime(find('dossiers.total')!.as_of):'Số liệu chỉ hiển thị khi máy chủ xác nhận.'}</small>{all.length>0&&<DashboardLink onClick={()=>setMetricModal(true)}>Xem chỉ tiêu khác</DashboardLink>}</Toolbar>
   <Dialog open={metricModal&&all.length>0} onClose={()=>setMetricModal(false)} title="Chỉ tiêu hồ sơ của tôi" size="wide" footer={<Button onClick={()=>setMetricModal(false)}>Đóng</Button>}>
    <DataTable rows={all} rowKey={m=>m.name} columns={[{key:'name',label:'Chỉ tiêu',cell:m=>labels[m.name]??m.name},{key:'value',label:'Giá trị',cell:m=>m.value,align:'right'},{key:'denom',label:'Mẫu số',cell:m=>m.denominator??'—'},{key:'unit',label:'Đơn vị',cell:m=>m.unit==='case'?'Hồ sơ':m.unit},{key:'date',label:'Cập nhật',cell:m=>dateTime(m.as_of)}]}/>
   </Dialog>
  </>}
 </div>;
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
