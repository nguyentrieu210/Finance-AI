import {useEffect,useRef,useState} from 'react';
import type {components} from '../../generated/api';
type Risk=components['schemas']['Risk'];
type Pending={id:string;version:string;key:string;body:string};
export function RiskCases(){
 const [token,setToken]=useState(''),[connected,setConnected]=useState(false);
 const [rows,setRows]=useState<Risk[]>([]),[cursor,setCursor]=useState<string>();
 const [selected,setSelected]=useState<Risk>(),[version,setVersion]=useState('');
 const [reason,setReason]=useState(''),[evidence,setEvidence]=useState('');
 const [decision,setDecision]=useState('CONFIRMED'),[status,setStatus]=useState('');
 const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const credential=useRef(''),active=useRef(false),pending=useRef<Pending|null>(null);
 const abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>{abort.current?.abort();credential.current='';},[]);
 async function api(path:string,signal:AbortSignal,init:RequestInit={}){
  return fetch(path,{...init,headers:{Authorization:'Bearer '+credential.current,...init.headers},signal,cache:'no-store',credentials:'omit',redirect:'error'});
 }
 async function run(action:(signal:AbortSignal)=>Promise<void>){
  if(active.current||!credential.current)return;
  active.current=true;setBusy(true);
  const controller=new AbortController();abort.current=controller;
  try{await action(controller.signal);}catch(e){if(!controller.signal.aborted)setStatus(e instanceof Error?e.message:'Không kết nối được.');}
  finally{if(!controller.signal.aborted){active.current=false;setBusy(false);}}
 }
 async function load(signal:AbortSignal,next?:string){
  const q=new URLSearchParams({limit:'30'});if(next)q.set('cursor',next);
  const response=await api('/v1/risks?'+q,signal);
  if(!response.ok)throw new Error('Không đọc được cảnh báo: '+response.status);
  const page=await response.json() as {items:Risk[];next_cursor?:string};
  if(!Array.isArray(page.items))throw new Error('Danh sách không hợp lệ.');
  if(signal.aborted)return;
  setRows(page.items);setCursor(page.next_cursor);setConnected(true);setSelected(undefined);setVersion('');
  setReason('');setEvidence('');setStatus('Đã tải cảnh báo thuộc phạm vi được cấp quyền.');
 }
 async function inspect(signal:AbortSignal,id:string){
  const response=await api('/v1/risks/'+encodeURIComponent(id),signal);
  if(!response.ok)throw new Error('Không đọc được chi tiết: '+response.status);
  const row=await response.json() as Risk;
  const v=response.headers.get('finance-version');
  if(!v||row.id!==id)throw new Error('Biên nhận phiên bản không hợp lệ.');
  if(signal.aborted)return;
  setSelected(row);setVersion(v);setEvidence('');setReason('');
 }
 function submit(){
  if(!pending.current){
   if(!selected||selected.state!=='OPEN'||!version||!reason.trim())return;
   const ids=evidence.split(/[\s,;]+/).filter(Boolean);
   if(!ids.length||ids.length>64||new Set(ids).size!==ids.length||!ids.every(x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))){setStatus('Nhập 1–64 UUID bằng chứng hợp lệ, không trùng.');return;}
   pending.current={id:selected.id,version,key:crypto.randomUUID(),body:JSON.stringify({decision,reason:reason.trim(),evidence_ids:ids})};
  }
  const cmd=pending.current;
  setUncertain(true);
  void run(async signal=>{
   const response=await api('/__diagnostics/risks/'+encodeURIComponent(cmd.id)+'/decision',signal,{method:'POST',headers:{'Content-Type':'application/json','If-Finance-Version':cmd.version,'Idempotency-Key':cmd.key},body:cmd.body});
   if(!response.ok){
    if(response.status<500){pending.current=null;setUncertain(false);setSelected(undefined);}
    throw new Error('Không ghi được quyết định: '+response.status);
   }
   const receipt=await response.json() as Risk;
   const expected=JSON.parse(cmd.body).decision==='ESCALATED'?'ESCALATED':'RESOLVED';
   if(receipt.id!==cmd.id||receipt.state!==expected)throw new Error('Biên nhận không khớp. Thử lại đúng lệnh.');
   pending.current=null;setUncertain(false);await load(signal);
   if(!signal.aborted)setStatus('Đã ghi nhận quyết định. Escalation không phải phê duyệt hoặc giải phóng hạn mức.');
  });
 }
 function disconnect(){abort.current?.abort();credential.current='';active.current=false;setConnected(false);setBusy(false);setRows([]);setCursor(undefined);setSelected(undefined);setReason('');setEvidence('');}
 return <section className="space-y-2"><h3>Xử lý cảnh báo rủi ro</h3>
  <p>Kế toán được phân công mới được ra quyết định. Cảnh báo không tự phê duyệt hồ sơ.</p>
  <label>Token Accountant<input type="password" autoComplete="off" value={token} disabled={connected||busy} onChange={e=>setToken(e.target.value)}/></label>
  <div className="actions"><button disabled={busy||uncertain||(!connected&&!token.trim())} onClick={()=>{if(!connected){credential.current=token.trim();setToken('');}void run(s=>load(s));}}>{connected?'Làm mới':'Kết nối'}</button>
  <button disabled={busy||uncertain||!cursor} onClick={()=>void run(s=>load(s,cursor))}>Trang tiếp</button><button disabled={busy||uncertain} onClick={disconnect}>Ngắt</button></div>
  <div className="table-wrap"><table><thead><tr><th>Cảnh báo</th><th>Mức độ</th><th>Trạng thái</th><th/></tr></thead><tbody>{rows.map(x=><tr key={x.id}><td>{x.code}</td><td>{x.severity}</td><td>{x.state}</td><td><button disabled={busy||uncertain} onClick={()=>void run(s=>inspect(s,x.id))}>Chi tiết</button></td></tr>)}</tbody></table></div>
  {selected&&<fieldset disabled={busy||uncertain||selected.state!=='OPEN'}><legend>{selected.code}</legend>
   <p>Evidence của cảnh báo: {selected.evidence_ids.join(', ')||'Chưa có OCR evidence; cần bổ sung bằng chứng hợp lệ.'}</p>
   <label>Quyết định<select value={decision} onChange={e=>setDecision(e.target.value)}><option value="CONFIRMED">Xác nhận</option><option value="DISMISSED">Bác bỏ có căn cứ</option><option value="ESCALATED">Chuyển cấp xử lý</option></select></label>
   <label>Lý do<textarea maxLength={4096} value={reason} onChange={e=>setReason(e.target.value)}/></label>
   <label>Evidence UUID<textarea value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
   <button disabled={!reason.trim()||!evidence.trim()} onClick={submit}>Ghi quyết định</button>
  </fieldset>}
  {uncertain&&<button disabled={busy} onClick={submit}>Thử lại đúng lệnh cũ</button>}
  <p role="status">{status}</p>
 </section>;
}
