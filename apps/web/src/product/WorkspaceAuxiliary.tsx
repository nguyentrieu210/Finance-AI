import {Row,Panel,TableFrame} from '../ui-kit';
import {Button,Input,DataGrid,Badge,Alert,Pagination,CompactCode,Dialog,Icon,Select,NavLink} from '../ui-kit';
import {useEffect,useState} from 'react';
import type {operations,components} from '../generated/api';
import {sessionApi,query,message} from './sessionApi';
import {navigate,kinds,statuses} from './DossierPages';
import {SessionEvidenceViewer} from './SessionEvidenceViewer';
import {uuid} from './adminRegistryConfig';
type C=operations['getWorkspaceDossier']['responses'][200]['content']['application/json'];
type J=operations['listWorkspaceJobs']['responses'][200]['content']['application/json']['items'][number];
type Field=components['schemas']['Field'];
type Page<T>={items:T[];next_cursor?:string};
function useList<T>(endpoint:string){const [items,setItems]=useState<T[]>([]),[cursor,setCursor]=useState(''),[next,setNext]=useState(''),[loading,setLoading]=useState(true),[err,setErr]=useState(''),[refresh,setRefresh]=useState(0);
 useEffect(()=>{const c=new AbortController();setLoading(true);setErr('');setItems([]);sessionApi<Page<T>>(query(endpoint,{limit:'50',cursor}),{signal:c.signal}).then(r=>{if(!c.signal.aborted){setItems(r.data.items);setNext(r.data.next_cursor??'')}}).catch(e=>{if(!c.signal.aborted)setErr(message(e))}).finally(()=>{if(!c.signal.aborted)setLoading(false)});return()=>c.abort()},[endpoint,cursor,refresh]);return {items,loading,err,cursor,next,setCursor,reload:()=>setRefresh(v=>v+1)}}
function PageButtons({p}:{p:{loading:boolean;cursor:string;next:string;setCursor:(s:string)=>void}}){return <Row ><Button type="submit" disabled={p.loading||!p.cursor} onClick={()=>p.setCursor('')}>Trang đầu</Button><Button type="submit" disabled={p.loading||!p.next} onClick={()=>p.setCursor(p.next)}>Trang tiếp</Button></Row>}
export function CommandQueue(){
 const p=useList<C>('/v1/workspace/dossiers'),[kind,setKind]=useState(''),[status,setStatus]=useState(''),[selected,setSelected]=useState<C>();
 const rows=p.items.filter(r=>(!kind||r.kind===kind)&&(!status||r.status===status));
 const links=(r:C)=>[
 {label:'Chi tiết hồ sơ',to:'/dossiers/'+r.id,allowed:r.can_request},
 {label:'Kiểm soát',to:'/review/'+r.id,allowed:r.can_account},
 {label:'Đối chiếu',to:'/dossiers/'+r.id+'/matching',allowed:r.can_request||r.can_account},
 {label:'Dữ liệu AI',to:'/dossiers/'+r.id+'/fields',allowed:r.can_request||r.can_account},
 {label:'Bằng chứng',to:'/dossiers/'+r.id+'/viewer',allowed:r.can_request||r.can_account},
 {label:'Ngoại lệ',to:'/dossiers/'+r.id+'/waivers',allowed:r.can_request||r.can_approve},
 {label:'Thanh toán',to:'/dossiers/'+r.id+'/payment',allowed:r.can_request||r.can_approve},
 {label:'Hạn mức',to:'/dossiers/'+r.id+'/reservations',allowed:r.can_request||r.can_approve||r.can_account}
 ].filter(x=>x.allowed);
 return <Panel>{p.err&&<Alert tone="danger">{p.err}</Alert>}<DataGrid<C> rows={rows} rowKey={r=>r.id} busy={p.loading} searchPlaceholder="Tìm mã hồ sơ trong trang…" empty={p.err?'Không tải được hồ sơ.':'Không có hồ sơ phù hợp.'}
 filters={<><label>Loại<Select aria-label="Loại hồ sơ" value={kind} onChange={e=>setKind(e.target.value)}><option value="">Tất cả</option>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label><label>Trạng thái<Select aria-label="Trạng thái hồ sơ" value={status} onChange={e=>setStatus(e.target.value)}><option value="">Tất cả</option>{Object.entries(statuses).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label></>}
 actions={<Button disabled={p.loading} onClick={()=>{setSelected(undefined);p.reload()}}><Icon name="refresh"/>Làm mới</Button>}
 columns={[
 {key:'code',label:'Mã hồ sơ',width:180,cell:r=>r.can_request?<NavLink to={'/dossiers/'+r.id} onNavigate={navigate}><CompactCode value={r.code}/></NavLink>:<CompactCode value={r.code}/>,searchValue:r=>r.code,sortValue:r=>r.code},
 {key:'kind',label:'Loại hồ sơ',width:145,cell:r=>(kinds as Record<string,string>)[r.kind]??r.kind,searchValue:r=>(kinds as Record<string,string>)[r.kind]??r.kind,sortValue:r=>r.kind},
 {key:'status',label:'Trạng thái',width:145,cell:r=><Badge tone={r.status==='ACCEPTED'?'success':r.status==='NEEDS_INPUT'||r.status==='RETURNED'?'warning':'neutral'}>{(statuses as Record<string,string>)[r.status]??r.status}</Badge>,searchValue:r=>(statuses as Record<string,string>)[r.status]??r.status,sortValue:r=>r.status},
 {key:'actions',label:'Thao tác',width:180,cell:r=><div className="nv-queue-actions">{r.can_request?<Button onClick={()=>navigate('/dossiers/'+r.id)}>Chi tiết</Button>:r.can_account?<Button onClick={()=>navigate('/review/'+r.id)}>Kiểm soát</Button>:null}{links(r).length>0&&<Button onClick={()=>setSelected(r)} aria-label={'Thao tác hồ sơ '+r.code}>Thao tác</Button>}</div>}
 ]}/><Pagination previous={!!p.cursor} next={!!p.next} busy={p.loading} onPrevious={()=>{setSelected(undefined);p.setCursor('')}} onNext={()=>{setSelected(undefined);p.setCursor(p.next)}}/>
 <Dialog open={!!selected} onClose={()=>setSelected(undefined)} title="Thao tác hồ sơ" footer={<Button onClick={()=>setSelected(undefined)}>Đóng</Button>}>{selected&&<><p className="break-all">{selected.code}</p><div className="nv-queue-dialog-actions">{links(selected).map(l=><Button key={l.to} onClick={()=>{setSelected(undefined);navigate(l.to)}}>{l.label}<Icon name="arrowRight"/></Button>)}</div></>}</Dialog></Panel>;
}
export function OperationsPage(){const p=useList<J>('/v1/jobs'),[health,setHealth]=useState('Chưa kiểm tra');async function check(){setHealth('Đang kiểm tra');try{const r=await fetch('/health/ready',{cache:'no-store',credentials:'same-origin',redirect:'error'});setHealth(r.ok?'API sẵn sàng (không chứng nhận worker)':'API chưa sẵn sàng: '+r.status)}catch{setHealth('Không kết nối được API')}}return <Panel>{p.err&&<Alert tone="danger">{p.err}</Alert>}<Alert tone="info">{health}. Chỉ các công việc do phiên người dùng hiện tại khởi tạo.</Alert><DataGrid rows={p.items} rowKey={j=>j.id} busy={p.loading} columns={[{key:'id',label:'Mã công việc',width:300,cell:j=>j.id,searchValue:j=>j.id},{key:'state',label:'Trạng thái',cell:j=><Badge>{j.state}</Badge>,searchValue:j=>j.state,sortValue:j=>j.state},{key:'attempt',label:'Lượt thử',width:90,cell:j=>j.attempt,align:'right'},{key:'progress',label:'Tiến độ',width:140,cell:j=>j.progress+'%',align:'right'},{key:'error',label:'Mã lỗi',cell:j=>j.error_code??'—'}]} actions={<><Button disabled={p.loading} onClick={p.reload}>Làm mới</Button><Button onClick={()=>void check()}>Kiểm tra API</Button></>}/><Pagination previous={!!p.cursor} next={!!p.next} busy={p.loading} onPrevious={()=>p.setCursor('')} onNext={()=>p.setCursor(p.next)}/></Panel>}
export function EvidencePage({id}:{id:string}){const p=useList<Field>('/v1/dossiers/'+encodeURIComponent(id)+'/fields'),[e,setE]=useState(''),[manual,setManual]=useState('');return <Panel className="space-y-2"><Row ><Button type="submit" onClick={()=>navigate('/finance/command-queue')}>← Hồ sơ</Button><Button type="submit" onClick={p.reload}>Làm mới</Button><Input value={manual} onChange={x=>setManual(x.target.value)} placeholder="ID bằng chứng"/><Button type="submit" disabled={!uuid.test(manual)} onClick={()=>setE(manual)}>Mở bằng chứng</Button></Row>{p.err&&<p role="alert">{p.err}</p>}<TableFrame ><table><thead><tr><th>Trường</th><th>Giá trị nguồn</th><th>Bằng chứng</th></tr></thead><tbody>{p.items.map(f=><tr key={f.id}><td>{f.path}</td><td>{f.raw_value??'—'}</td><td>{f.evidence_ids.map((id,i)=><Button type="submit" key={id} onClick={()=>setE(id)}>Xem {i+1}</Button>)}</td></tr>)}</tbody></table></TableFrame><PageButtons p={p}/>{e&&<SessionEvidenceViewer dossierId={id} key={e} id={e} onClose={()=>setE('')}/>}</Panel>}
