import {useEffect,useRef,useState} from 'react';
type Item={id:string;code:string;severity:string;evidence_ids:string[];reviewed:boolean};
type Command={id:string;key:string;body:string};
export function EscalationQueue(){
 const [token,setToken]=useState(''),[rows,setRows]=useState<Item[]>([]),[selected,setSelected]=useState<Item>();
 const [next,setNext]=useState<string>(),[reason,setReason]=useState(''),[status,setStatus]=useState('');
 const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const active=useRef(false),pending=useRef<Command|null>(null),abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);
 async function run(action:(signal:AbortSignal)=>Promise<void>){
  if(active.current||!token.trim())return;
  active.current=true;setBusy(true);const c=new AbortController();abort.current=c;
  try{await action(c.signal);}catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối');}
  finally{active.current=false;if(!c.signal.aborted)setBusy(false);}
 }
 async function load(signal:AbortSignal,after?:string){
  const q=new URLSearchParams({limit:'30'});if(after)q.set('after',after);
  const res=await fetch('/__diagnostics/risks/escalations?'+q,{headers:{Authorization:'Bearer '+token.trim()},signal,cache:'no-store',credentials:'omit',redirect:'error'});
  if(!res.ok)throw new Error('HTTP '+res.status);
  const page=await res.json() as {items:Item[];next_after?:string};
  if(!Array.isArray(page.items))throw new Error('Danh sách không hợp lệ');
  if(!signal.aborted){setRows(page.items);setNext(page.next_after);setSelected(undefined);setReason('');setStatus('Đã tải hàng đợi chuyển cấp.');}
 }
 function submit(){
  if(active.current)return;
  if(!pending.current){
   if(!selected||selected.reviewed||!reason.trim()||!selected.evidence_ids.length)return;
   pending.current={id:selected.id,key:crypto.randomUUID(),body:JSON.stringify({reason:reason.trim(),evidence_ids:selected.evidence_ids})};
  }
  const command=pending.current;setUncertain(true);
  void run(async signal=>{
   const res=await fetch('/__diagnostics/risks/'+encodeURIComponent(command.id)+'/escalation-review',{method:'POST',headers:{Authorization:'Bearer '+token.trim(),'Content-Type':'application/json','Idempotency-Key':command.key},body:command.body,signal,cache:'no-store',credentials:'omit',redirect:'error'});
   if(!res.ok){if(res.status<500){pending.current=null;setUncertain(false);}throw new Error('HTTP '+res.status);}
   const receipt=await res.json();
   if(receipt.risk_id!==command.id||receipt.status!=='ESCALATION_REVIEW_RECORDED')throw new Error('Biên nhận không hợp lệ');
   pending.current=null;setUncertain(false);
   if(!signal.aborted){setRows(old=>old.map(x=>x.id===command.id?{...x,reviewed:true}:x));setSelected(undefined);setReason('');setStatus('Đã ghi nhận ý kiến Finance Approver. Chưa giải tỏa cảnh báo.');}
  });
 }
 return <section><h3>Hàng đợi chuyển cấp Finance Approver</h3><p>Chỉ người độc lập với chủ hồ sơ và kế toán chuyển cấp được xem và ghi ý kiến. Không tự duyệt hoặc giải tỏa hạn mức.</p>
 <fieldset disabled={busy||uncertain}><label>Token Finance Approver<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);setRows([]);setSelected(undefined);setNext(undefined);}}/></label>
 <button disabled={!token.trim()} onClick={()=>void run(s=>load(s))}>Tải hàng đợi</button><button disabled={!next} onClick={()=>void run(s=>load(s,next))}>Trang tiếp</button></fieldset>
 <table><thead><tr><th>Cảnh báo</th><th>Mức độ</th><th>Ý kiến độc lập</th><th/></tr></thead><tbody>{rows.map(x=><tr key={x.id}><td>{x.code}</td><td>{x.severity}</td><td>{x.reviewed?'Đã ghi':'Chưa ghi'}</td><td><button disabled={busy||uncertain||x.reviewed} onClick={()=>{setSelected(x);setReason('');}}>Chọn</button></td></tr>)}</tbody></table>
 {selected&&<fieldset disabled={busy||uncertain}><legend>{selected.code}</legend><p>Evidence: {selected.evidence_ids.join(', ')}</p><label>Ý kiến<textarea maxLength={4096} value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={!reason.trim()||!selected.evidence_ids.length} onClick={submit}>Ghi ý kiến</button></fieldset>}
 {uncertain&&<button disabled={busy} onClick={submit}>Thử lại đúng lệnh</button>}<p role="status">{status}</p></section>;
}
