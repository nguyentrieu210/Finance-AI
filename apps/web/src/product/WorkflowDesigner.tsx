import {Input,Select} from '../ui-kit';
import {useEffect,useRef,useState} from 'react';
import {Button} from './Controls';
type Edge={command:string;from:string;to:string;role:string;guard_refs:string[]};
type Workflow={id:string;policy_id:string;name:string;version:number;state:string;hash:string};
type Definition=Workflow&{workflow_id:string;definition:{version:number;transitions:Edge[]}};
type Policy={id:string;name?:string;dossier_kind?:string;state:string};
type Page<T>={items:T[];next_cursor?:string};
type Pending={path:string;body:string;key:string;version?:string};
const states:Record<string,string>={DRAFT:'Nháp',PROCESSING:'Xử lý',NEEDS_INPUT:'Cần bổ sung',REVIEWABLE:'Chờ kiểm tra',READY:'Sẵn sàng xuất',EXPORTED:'Đã xuất',HANDED_OFF:'Bàn giao',ACCOUNTING_REVIEW:'Kế toán kiểm soát',ACCEPTED:'Tiếp nhận',RETURNED:'Trả lại'};
const roles:Record<string,string>={REQUESTER:'Người lập',SYSTEM:'Hệ thống',ACCOUNTANT:'Kế toán độc lập'};
async function api<T>(path:string,signal:AbortSignal,init:RequestInit={}):Promise<T>{
 const r=await fetch(path,{...init,signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!r.ok)throw Error(r.status===403?'Cần quyền quản trị chính sách.':r.status===401?'Phiên đăng nhập hết hạn.':r.status===409?'Phiên bản hoặc chính sách đã thay đổi.':'Yêu cầu không thành công ('+r.status+').');
 return await r.json() as T;
}
export function WorkflowDesigner(){
 const [items,setItems]=useState<Workflow[]>([]),[policies,setPolicies]=useState<Policy[]>([]),[cursor,setCursor]=useState(''),[policyCursor,setPolicyCursor]=useState('');
 const [baseline,setBaseline]=useState<Edge[]>([]),[edges,setEdges]=useState<Edge[]>([]),[current,setCurrent]=useState<Definition>(),[name,setName]=useState(''),[policy,setPolicy]=useState(''),[reason,setReason]=useState(''),[version,setVersion]=useState(''),[selected,setSelected]=useState('DRAFT');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[uncertain,setUncertain]=useState(false);
 const active=useRef<AbortController|null>(null),pending=useRef<Pending|null>(null);
 useEffect(()=>()=>{active.current?.abort();active.current=null},[]);
 async function run(task:(signal:AbortSignal)=>Promise<void>){
  if(active.current)return;const c=new AbortController();active.current=c;setBusy(true);setError('');
  try{await task(c.signal)}catch(e){if(!c.signal.aborted)setError((e as Error).message)}
  finally{if(active.current===c){active.current=null;setBusy(false)}}
 }
 async function list(signal:AbortSignal,after=''){
  const q=new URLSearchParams({limit:'50'});if(after)q.set('cursor',after);
  const p=await api<Page<Workflow>>('/product-api/workflows?'+q,signal);
  if(!signal.aborted){setItems(old=>after?[...old,...p.items]:p.items);setCursor(p.next_cursor??'')}
 }
 async function loadPolicies(signal:AbortSignal,after=''){
  const q=new URLSearchParams({limit:'100'});if(after)q.set('cursor',after);
  const p=await api<Page<Policy>>('/product-api/policies?'+q,signal);
  if(!signal.aborted){setPolicies(old=>after?[...old,...p.items.filter(x=>x.state==='DRAFT')]:p.items.filter(x=>x.state==='DRAFT'));setPolicyCursor(p.next_cursor??'')}
 }
 async function defaults(signal:AbortSignal){
  const d=await api<{transitions:Edge[];runtime_custom_edges:boolean}>('/product-api/workflows/defaults',signal);
  if(d.transitions.length!==11||d.runtime_custom_edges)throw Error('Cấu hình lõi không tương thích.');
  if(!signal.aborted){setBaseline(d.transitions);setEdges(d.transitions)}
 }
 useEffect(()=>{void run(async s=>{await defaults(s);await list(s);await loadPolicies(s)})},[]);
 async function open(signal:AbortSignal,id:string,revision?:string){
  const d=await api<Definition>('/product-api/workflows/'+encodeURIComponent(id)+'/definition'+(revision?'?'+new URLSearchParams({version:revision}):''),signal);
  if(d.workflow_id!==id||d.definition.version!==d.version||!Array.isArray(d.definition.transitions))throw Error('Phiên bản quy trình không khớp.');
  if(!signal.aborted){setCurrent(d);setName(d.name);setPolicy(d.policy_id);setEdges(d.definition.transitions);setVersion(String(d.version));setReason('');setMessage('')}
 }
 function fresh(){setCurrent(undefined);setName('');setPolicy('');setReason('');setVersion('');setEdges(baseline);setMessage('')}
 const writable=!current||(current.state==='DRAFT'&&items.find(i=>i.id===current.workflow_id)?.version===current.version);
 function save(){void run(async signal=>{
   if(!pending.current){
    if(!writable||!name.trim()||!policy||edges.length!==11||current&&!reason.trim())throw Error('Cần hoàn thiện tên, chính sách và lý do sửa.');
    const path=current?'/product-api/workflows/'+current.workflow_id+'/revise':'/product-api/workflows';
    const body=JSON.stringify(current?{name:name.trim(),transitions:edges,reason:reason.trim()}:{name:name.trim(),policy_id:policy,transitions:edges});
    pending.current={path,body,key:crypto.randomUUID(),version:current?'"v1:workflow:'+current.workflow_id+':'+current.version+'"':undefined};
   }
   const cmd=pending.current;setUncertain(true);
   const headers:Record<string,string>={'Content-Type':'application/json','Idempotency-Key':cmd.key};
   if(cmd.version)headers['If-Finance-Version']=cmd.version;
   const receipt=await api<Workflow>(cmd.path,signal,{method:'POST',headers,body:cmd.body});
   if(!receipt.id||receipt.state!=='DRAFT')throw Error('Biên nhận không hợp lệ.');
   if(signal.aborted)return;
   pending.current=null;setUncertain(false);
   await list(signal);await open(signal,receipt.id,String(receipt.version));
   if(!signal.aborted)setMessage('Đã lưu '+receipt.name+' · phiên bản '+receipt.version);
 })}
 return <section className="nv-card nv-panel space-y-3">
  <div className="nv-row"><Button disabled={busy||uncertain} onClick={()=>void run(async s=>{await list(s);await loadPolicies(s)})}>Tải lại</Button><Button disabled={busy||uncertain||!baseline.length} onClick={fresh}>＋ Quy trình mới</Button></div>
  {error&&<p role="alert" className="nv-org-error">{error}</p>}{message&&<p role="status">{message}</p>}
  <div className="nv-table"><table><thead><tr><th>Tên quy trình</th><th>Phiên bản</th><th>Trạng thái</th><th/></tr></thead><tbody>{items.map(w=><tr key={w.id}><td>{w.name}</td><td>{w.version}</td><td>{w.state}</td><td><Button disabled={busy||uncertain} onClick={()=>void run(s=>open(s,w.id))}>Mở</Button></td></tr>)}{!items.length&&<tr><td colSpan={4}>Chưa có quy trình trong danh mục.</td></tr>}</tbody></table></div>
  {cursor&&<Button disabled={busy||uncertain} onClick={()=>void run(s=>list(s,cursor))}>Tải thêm</Button>}
  <form onSubmit={e=>{e.preventDefault();save()}}>
   <fieldset disabled={busy||uncertain||!writable} className="space-y-2">
    <div className="nv-row flex-wrap"><label>Tên quy trình<Input required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>
     <label>Chính sách nháp<Select required disabled={!!current} value={policy} onChange={e=>setPolicy(e.target.value)}><option value="">Chọn chính sách</option>{policy&&!policies.some(p=>p.id===policy)&&<option value={policy}>Chính sách đã liên kết</option>}{policies.map(p=><option key={p.id} value={p.id}>{p.name??p.dossier_kind??p.id}</option>)}</Select></label>
     {policyCursor&&!current&&<Button onClick={()=>void run(s=>loadPolicies(s,policyCursor))}>Tải thêm chính sách</Button>}</div>
    {current&&<label>Lý do tạo phiên bản mới<Input required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
   </fieldset>
   <Button type="submit" variant="primary" disabled={busy||(!uncertain&&(!writable||!name.trim()||!policy||edges.length!==11||!!current&&!reason.trim()))}>{uncertain?'Thử lại cùng lệnh':'Lưu phiên bản nháp'}</Button>
  </form>
  {uncertain&&!busy&&<Button onClick={()=>{pending.current=null;setUncertain(false);fresh();void run(s=>list(s))}}>Bỏ lệnh chờ và kiểm tra danh mục</Button>}
  {current&&<div className="nv-row flex-wrap"><label>Phiên bản lịch sử<Input type="number" min={1} value={version} onChange={e=>setVersion(e.target.value)}/></label><Button disabled={busy||uncertain||!/^\d+$/.test(version)} onClick={()=>void run(s=>open(s,current.workflow_id,version))}>Xem phiên bản</Button><Button disabled={busy||uncertain} onClick={()=>void run(s=>open(s,current.workflow_id))}>Mới nhất</Button></div>}
  <p>Luồng chuẩn bắt buộc của Core. Chưa cho thêm trạng thái, đổi vai trò hoặc bỏ guard; chưa thực thi điều kiện phê duyệt tùy chỉnh.</p>
  <div className="nv-row flex-wrap" aria-label="Trạng thái quy trình">{Object.keys(states).map(s=><Button key={s} variant={selected===s?'primary':'secondary'} aria-pressed={selected===s} onClick={()=>setSelected(s)}>{states[s]}</Button>)}</div>
  <div className="nv-table"><table><thead><tr><th>Thao tác</th><th>Từ</th><th>Đến</th><th>Vai trò</th><th>Điều kiện bắt buộc</th></tr></thead><tbody>{edges.filter(e=>e.from===selected||e.to===selected).map(e=><tr key={e.command+e.from+e.to}><td>{e.command}</td><td>{states[e.from]??e.from}</td><td>{states[e.to]??e.to}</td><td>{roles[e.role]??e.role}</td><td>{e.guard_refs.map(g=><span className="block" key={g}>{g}</span>)}</td></tr>)}</tbody></table></div>
  {current&&<small>Phiên bản đã lưu: {current.version} · {current.state} · SHA-256 {current.hash}</small>}
 </section>
}
