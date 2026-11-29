import { useEffect, useRef, useState } from 'react';
import type { components } from '../../generated/api';
type Audit = components['schemas']['Audit'];
type Page = { items: Audit[]; next_cursor?: string };

export function AuditLog() {
  const [token, setToken] = useState('');
  const [connected, setConnected] = useState(false);
  const [items, setItems] = useState<Audit[]>([]);
  const [cursor, setCursor] = useState<string>();
  const [status, setStatus] = useState('Chưa kết nối Auditor.');
  const [busy, setBusy] = useState(false);
  const [after,setAfter]=useState('0'),[through,setThrough]=useState('');
  const [preserveReason,setPreserveReason]=useState(''),[preserveUncertain,setPreserveUncertain]=useState(false);
  const preservePending=useRef<{key:string;reason:string}|null>(null);
  const credential = useRef('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => { abort.current?.abort(); credential.current=''; }, []);
  async function load(next?: string) {
    if (!credential.current || busy) return;
    abort.current?.abort(); const controller = new AbortController(); abort.current=controller;
    setBusy(true); setStatus('Đang đọc audit chain...');
    try {
      const query=new URLSearchParams({limit:'20'}); if(next)query.set('cursor',next);
      const response=await fetch('/v1/audit?'+query,{headers:{Authorization:'Bearer '+credential.current},cache:'no-store',credentials:'omit',signal:controller.signal});
      if(!response.ok){if(response.status===401||response.status===403){credential.current='';setConnected(false);}throw new Error(String(response.status));}
      const page=await response.json() as Page; if(!Array.isArray(page.items))throw new Error('invalid');
      setItems(page.items);setCursor(page.next_cursor);setConnected(true);setStatus('Đã đọc '+page.items.length+' audit event. Lượt đọc này được audit riêng.');
    } catch {if(!controller.signal.aborted){setItems([]);setCursor(undefined);setStatus('Không đọc được audit.');}}
    finally {if(!controller.signal.aborted)setBusy(false);}
  }
  async function exportCsv(){
    if(!connected||busy||!credential.current)return;
    const lo=Number(after),hi=Number(through);
    if(!after.trim()||!through.trim()||!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||lo<0||hi<=lo){setStatus('Nhập khoảng sequence hợp lệ.');return;}
    const controller=new AbortController();abort.current?.abort();abort.current=controller;setBusy(true);
    try{
      const q=new URLSearchParams({after:String(lo),through:String(hi)});
      const response=await fetch('/__diagnostics/audit/export?'+q,{headers:{Authorization:'Bearer '+credential.current},cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const hash=response.headers.get('x-finance-export-sha256'),receipt=response.headers.get('x-finance-export-receipt');
      if(!hash||!receipt||!/^text\/csv\b/.test(response.headers.get('content-type')??''))throw new Error('Biên nhận không hợp lệ');
      const bytes=await response.arrayBuffer();
      if(bytes.byteLength>1024*1024)throw new Error('CSV vượt giới hạn');
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(digest!==hash)throw new Error('SHA-256 không khớp');
      if(controller.signal.aborted)return;
      const url=URL.createObjectURL(new Blob([bytes],{type:'text/csv;charset=utf-8'}));
      try{const link=document.createElement('a');link.href=url;link.download='finance-audit.csv';link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      setStatus('Đã xuất CSV đã ẩn định danh; biên nhận '+receipt);
    }catch(e){if(!controller.signal.aborted)setStatus(e instanceof Error?e.message:'Xuất thất bại');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  async function preserve(){
    if(!connected||busy||!credential.current)return;
    if(!preservePending.current){
      if(!preserveReason.trim()||preserveReason.length>4096)return;
      preservePending.current={key:crypto.randomUUID(),reason:preserveReason.trim()};
    }
    const command=preservePending.current;
    const controller=new AbortController();abort.current?.abort();abort.current=controller;
    setBusy(true);setPreserveUncertain(true);
    try{
      const response=await fetch('/__diagnostics/audit/preservation',{method:'POST',headers:{Authorization:'Bearer '+credential.current,'Content-Type':'application/json','Idempotency-Key':command.key},body:JSON.stringify({reason:command.reason}),cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal});
      if(!response.ok){if(response.status<500){preservePending.current=null;setPreserveUncertain(false);}throw new Error('HTTP '+response.status);}
      const receipt=await response.json() as {id?:string;status?:string};
      if(!receipt.id||receipt.status!=='PRESERVATION_REQUESTED')throw new Error('Biên nhận không hợp lệ');
      if(controller.signal.aborted)return;
      preservePending.current=null;setPreserveUncertain(false);setPreserveReason('');
      setStatus('Đã ghi yêu cầu bảo toàn dữ liệu '+receipt.id+'. Chưa phải quyết định pháp lý.');
    }catch(e){if(!controller.signal.aborted)setStatus(e instanceof Error?e.message:'Không ghi được yêu cầu');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  function clear(){abort.current?.abort();credential.current='';setToken('');setConnected(false);setItems([]);setCursor(undefined);setBusy(false);setStatus('Đã ngắt Auditor.');}
  return <section aria-labelledby="audit-title"><h2 id="audit-title">Nhật ký kiểm toán</h2>
    <p>Chỉ tài khoản Auditor sandbox có quyền đọc. Không hiển thị raw token, chứng từ hoặc thông tin ngân hàng.</p>
    <label htmlFor="audit-token">Token Auditor sandbox</label><div className="actions">
      <input id="audit-token" type="password" autoComplete="off" maxLength={16384} value={token} disabled={busy||connected} onChange={e=>setToken(e.target.value)}/>
      <button className="primary" disabled={busy||connected||!token.trim()} onClick={()=>{credential.current=token.trim();setToken('');void load();}}>Kết nối</button>
      <button disabled={busy||preserveUncertain} onClick={clear}>Ngắt kết nối</button></div>
    <p role="status">{status}</p>
    <div className="table-wrap"><table><thead><tr><th>Vị trí trong trang</th><th>Hành động</th><th>Resource</th><th>Actor</th><th>Thời điểm</th><th>Digest</th></tr></thead>
      <tbody>{items.map((row,index)=><tr key={row.id}><td>{index+1}</td><td>{row.action}</td><td>{row.resource_id}</td><td>{row.actor_id}</td><td>{row.occurred_at}</td><td><code>{row.digest.slice(0,16)}…</code></td></tr>)}</tbody></table></div>
    <div className="actions"><button disabled={!connected||busy} onClick={()=>void load()}>Trang đầu</button><button disabled={!cursor||busy} onClick={()=>void load(cursor)}>Trang tiếp</button></div>
    <fieldset disabled={!connected||busy||preserveUncertain}>
      <legend>Xuất CSV kiểm toán (tối đa 1.000 sự kiện)</legend>
      <p>Khoảng sequence phải có cận trên cố định; không chứa actor, resource hoặc chứng từ. Đây không phải bằng chứng chuỗi toàn tenant.</p>
      <label>Sau sequence<input inputMode="numeric" value={after} onChange={e=>setAfter(e.target.value)}/></label>
      <label>Đến sequence (bao gồm)<input inputMode="numeric" value={through} onChange={e=>setThrough(e.target.value)}/></label>
      <button onClick={()=>void exportCsv()}>Xuất CSV và kiểm tra SHA-256</button>
    </fieldset>
    <fieldset disabled={!connected||busy||preserveUncertain}>
      <legend>Yêu cầu bảo toàn dữ liệu công ty</legend>
      <p>Yêu cầu bất biến để chuyển bộ phận có thẩm quyền; không kích hoạt xóa dữ liệu hoặc tự giải tỏa Legal Hold.</p>
      <label>Lý do<textarea maxLength={4096} value={preserveReason} onChange={e=>setPreserveReason(e.target.value)}/></label>
      <button disabled={!preserveReason.trim()} onClick={()=>void preserve()}>Ghi yêu cầu bảo toàn</button>
    </fieldset>
    {preserveUncertain&&<button disabled={busy} onClick={()=>void preserve()}>Thử lại đúng yêu cầu cũ</button>}
  </section>;
}
