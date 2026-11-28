import {useEffect,useRef,useState} from 'react';
import {ReviewWorkSession} from './ReviewWorkSession';
import type {components} from '../../generated/api';
type Dossier=components['schemas']['Dossier'];
type Field=components['schemas']['Field'];
type Readiness={dossier_id:string;dossier_version:number;revision_id:string;snapshot_id:string;status:string;review_id:string|null;assigned:boolean;independent:boolean;handoff_acknowledged:boolean;reconciliation_open:boolean;policy_published:boolean;blocking_checks:boolean;critical_count:number;confirmed_count:number;form_assertions_present:boolean};
type Review={id:string;snapshot_id:string;reviewer_id:string;decision:string;confirmed_field_ids:string[]};
type Command={key:string;dossier:string;version:number;operation:'begin'|'decide';classified:boolean;body:unknown};
export function AccountingReview(){
 const [token,setToken]=useState('');const [connected,setConnected]=useState(false);
 const [rows,setRows]=useState<Dossier[]>([]);const [cursor,setCursor]=useState<string>();
 const [selected,setSelected]=useState<Readiness>();const [fields,setFields]=useState<Field[]>([]);
 const [category,setCategory]=useState('');
 const [ids,setIds]=useState<string[]>([]);const [reason,setReason]=useState('');
 const [busy,setBusy]=useState(false);const [uncertain,setUncertain]=useState(false);const [status,setStatus]=useState('');
 const credential=useRef('');const request=useRef<AbortController|null>(null);const active=useRef(false);
 const pending=useRef<Command|null>(null);
 useEffect(()=>()=>{request.current?.abort();credential.current='';pending.current=null;},[]);
 async function api<T>(path:string,signal:AbortSignal,init:RequestInit={}):Promise<T>{
  const r=await fetch(path,{...init,headers:{...init.headers,Authorization:'Bearer '+credential.current},signal,cache:'no-store',credentials:'omit',redirect:'error'});
  if(!r.ok)throw new ApiError(r.status);
  return await r.json() as T;
 }
 async function run(task:(signal:AbortSignal)=>Promise<void>){
  if(active.current||!credential.current)return;
  active.current=true;setBusy(true);setStatus('');
  const c=new AbortController();request.current?.abort();request.current=c;
  try{await task(c.signal);}catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Không kết nối được.');}
  finally{if(!c.signal.aborted){active.current=false;setBusy(false);}}
 }
 async function list(signal:AbortSignal,next?:string){
  const query=new URLSearchParams({limit:'30'});if(next)query.set('cursor',next);
  const page=await api<{items:Dossier[];next_cursor?:string}>('/v1/review/queue?'+query,signal);
  if(signal.aborted)return;
  if(!Array.isArray(page.items))throw new Error('Hàng đợi không hợp lệ.');
  setRows(page.items);setCursor(page.next_cursor);setConnected(true);setSelected(undefined);setFields([]);setIds([]);setReason('');setCategory('');
  setStatus('Đã tải hàng đợi được phân công.');
 }
 async function inspect(signal:AbortSignal,id:string){
  const readiness=await api<Readiness>('/__diagnostics/dossiers/'+encodeURIComponent(id)+'/review-readiness',signal);
  if(signal.aborted)return;
  if(readiness.dossier_id!==id||!readiness.assigned||!readiness.independent)throw new Error('Sai phạm vi xét duyệt.');
  const all:Field[]=[];let next:string|undefined;const seen=new Set<string>();
  do{
   const q=new URLSearchParams({limit:'100'});if(next)q.set('cursor',next);
   const page=await api<{items:Field[];next_cursor?:string}>('/v1/dossiers/'+encodeURIComponent(id)+'/fields?'+q,signal);
   if(signal.aborted)return;
   if(!Array.isArray(page.items))throw new Error('Danh sách trường không hợp lệ.');
   for(const field of page.items){if(seen.has(field.id)||all.length>=1000)throw new Error('Danh sách trường vượt giới hạn hoặc trùng.');seen.add(field.id);all.push(field);}
   if(next&&page.next_cursor===next)throw new Error('Con trỏ bị lặp.');
   next=page.next_cursor;
  }while(next);
  if(signal.aborted)return;
  setSelected(readiness);setFields(all);setIds([]);setReason('');
  setStatus('Điều kiện chỉ để tham khảo; server kiểm tra lại khi ghi quyết định.');
 }
 const eligible=Boolean(selected?.handoff_acknowledged&&!selected.reconciliation_open&&selected.policy_published&&!selected.blocking_checks);
 function submit(operation:'begin'|'decide',decision?:'ACCEPTED'|'RETURNED'){
  if(!pending.current){
   if(!selected||!reason.trim()||reason.length>4096)return;
   if(operation==='begin'&&(selected.status!=='HANDED_OFF'||!selected.handoff_acknowledged||selected.reconciliation_open))return;
   if(operation==='decide'&&(selected.status!=='ACCOUNTING_REVIEW'||!selected.review_id))return;
   if(decision==='ACCEPTED'&&(!eligible||ids.length!==selected.critical_count))return;
   if(decision==='RETURNED'&&!category)return;
   pending.current={key:crypto.randomUUID(),dossier:selected.dossier_id,version:selected.dossier_version,operation,classified:decision==='RETURNED',body:operation==='begin'?{reason:reason.trim(),evidence_ids:[]}:{snapshot_id:selected.snapshot_id,decision,confirmed_field_ids:decision==='ACCEPTED'?ids:[],reason:reason.trim(),...(decision==='RETURNED'?{category}:{})}};
  }
  const cmd=pending.current;setUncertain(true);
  void run(async signal=>{
   try{
    const base='/v1/dossiers/'+encodeURIComponent(cmd.dossier);
    const receipt=await api<Dossier|Review>((cmd.classified?'/__diagnostics/dossiers/'+encodeURIComponent(cmd.dossier)+'/classified-return':base+(cmd.operation==='begin'?'/begin-review':'/review')),signal,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':cmd.key,'If-Finance-Version':'"v1:dossier:'+cmd.dossier+':'+cmd.version+'"'},body:JSON.stringify(cmd.body)});
    if(signal.aborted)return;
    if(cmd.operation==='begin'){
      if(!('status' in receipt)||receipt.id!==cmd.dossier||receipt.status!=='ACCOUNTING_REVIEW'||receipt.version<cmd.version+1)throw new Error('Biên nhận bắt đầu không hợp lệ.');
    }else if(!('decision' in receipt)||receipt.snapshot_id!==(cmd.body as {snapshot_id:string}).snapshot_id||receipt.decision!==(cmd.body as {decision:string}).decision)throw new Error('Biên nhận quyết định không hợp lệ.');
    pending.current=null;setUncertain(false);await list(signal);
    if(!signal.aborted)setStatus('Đã ghi nhận lệnh xét duyệt. Không thực hiện thanh toán.');
   }catch(e){if(e instanceof ApiError&&e.code<500){pending.current=null;setUncertain(false);setSelected(undefined);setFields([]);setIds([]);}throw e;}
  });
 }
 function clear(){request.current?.abort();credential.current='';pending.current=null;active.current=false;setBusy(false);setConnected(false);setSelected(undefined);setRows([]);setCursor(undefined);setFields([]);setIds([]);setReason('');setStatus('Đã ngắt.');}
 return <section className="space-y-2">
  <h2>Hàng đợi xét duyệt kế toán</h2><p>Chỉ Accountant được phân công. Không tự phê duyệt, không tự thanh toán.</p>
  <label>Token Accountant<input type="password" autoComplete="off" value={token} disabled={busy||connected} onChange={e=>setToken(e.target.value)}/></label>
  <div className="actions"><button disabled={busy||uncertain||(!connected&&!token.trim())} onClick={()=>{if(!connected){credential.current=token.trim();setToken('');}void run(s=>list(s));}}>{connected?'Tải hàng đợi':'Kết nối'}</button>
   <button disabled={busy||uncertain||!cursor} onClick={()=>void run(s=>list(s,cursor))}>Trang tiếp</button><button disabled={busy||uncertain} onClick={clear}>Ngắt</button></div>
  <div className="table-wrap"><table><thead><tr><th>Hồ sơ</th><th>Trạng thái</th><th>Version</th><th/></tr></thead><tbody>{rows.map(row=><tr key={row.id}><td>{row.code}</td><td>{row.status}</td><td>{row.version}</td><td><button disabled={busy||uncertain} onClick={()=>{setSelected(undefined);setFields([]);void run(s=>inspect(s,row.id));}}>Kiểm tra</button></td></tr>)}</tbody></table></div>
  {selected&&<div className="space-y-2">
   <p>Snapshot <code>{selected.snapshot_id}</code> · v{selected.dossier_version}</p>
   <table><tbody><tr><th>Biên nhận bàn giao</th><td>{selected.handoff_acknowledged?'Đã xác nhận':'Chưa xác nhận'}</td></tr><tr><th>Đối soát</th><td>{selected.reconciliation_open?'Còn tồn tại':'Không có tồn tại'}</td></tr><tr><th>Chính sách</th><td>{selected.policy_published?'Đã ban hành':'Không hợp lệ'}</td></tr><tr><th>Kiểm tra chặn</th><td>{selected.blocking_checks?'Có':'Không'}</td></tr><tr><th>Trường trọng yếu</th><td>{selected.critical_count}</td></tr><tr><th>Dữ liệu khai báo</th><td>{selected.form_assertions_present?'Có, chưa xác minh':'Không có'}</td></tr></tbody></table>
   {selected.status==='ACCOUNTING_REVIEW'&&selected.review_id&&<ReviewWorkSession key={selected.review_id} review={selected.review_id} credential={credential.current}/>}
   <fieldset disabled={busy||uncertain}>
    <legend>Chọn các trường đã kiểm tra độc lập</legend>
    {fields.map(f=><label key={f.id} className="flex gap-2"><input type="checkbox" checked={ids.includes(f.id)} disabled={!f.evidence_ids.length} onChange={e=>setIds(old=>e.target.checked?[...old,f.id]:old.filter(x=>x!==f.id))}/>{f.path} · {f.normalized_value??'—'} · {f.state}</label>)}
    <p>Chọn đúng tập trường trọng yếu; server từ chối tập sai hoặc thiếu bằng chứng.</p>
    {selected.status==='ACCOUNTING_REVIEW'&&<label>Nhóm nguyên nhân nếu trả hồ sơ<select value={category} onChange={e=>setCategory(e.target.value)}><option value="">Chọn nguyên nhân</option><option value="MISSING_DOCUMENT">Thiếu chứng từ</option><option value="DATA_MISMATCH">Sai lệch dữ liệu</option><option value="POLICY_REQUIREMENT">Yêu cầu chính sách</option><option value="FINANCIAL_CONTROL">Kiểm soát tài chính</option><option value="EXTERNAL_RECONCILIATION">Đối soát bên ngoài</option><option value="OTHER">Khác</option></select></label>}
    <label>Lý do<textarea maxLength={4096} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   </fieldset>
   <div className="actions">
    {selected.status==='HANDED_OFF'&&<button disabled={busy||uncertain||!reason.trim()||!selected.handoff_acknowledged||selected.reconciliation_open} onClick={()=>submit('begin')}>Bắt đầu xét duyệt</button>}
    {selected.status==='ACCOUNTING_REVIEW'&&<><button disabled={busy||uncertain||!eligible||!reason.trim()||ids.length!==selected.critical_count} onClick={()=>submit('decide','ACCEPTED')}>Chấp nhận hồ sơ</button><button disabled={busy||uncertain||!reason.trim()||!category||selected.reconciliation_open} onClick={()=>submit('decide','RETURNED')}>Trả hồ sơ</button></>}
    {uncertain&&<button disabled={busy} onClick={()=>submit(pending.current?.operation??'decide')}>Thử lại đúng lệnh cũ</button>}
   </div>
  </div>}
  <p role="status">{status}</p>
 </section>;
}
class ApiError extends Error{constructor(public readonly code:number){super('HTTP '+code+' — kiểm tra quyền hoặc tải lại hồ sơ.');}}
