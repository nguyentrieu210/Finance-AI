import {useEffect,useRef,useState} from 'react';
type Row={id:string;as_of_unix_s:number;fresh_until_unix_s:number;event_count:number;source_sha256:string;fresh:boolean};
export function ErpStageReceipts(){
 const [token,setToken]=useState(''),[rows,setRows]=useState<Row[]>([]),[next,setNext]=useState<number|null>(null),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
 const active=useRef(false),abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);
 async function load(after?:number){
   if(active.current||!token.trim())return;
   active.current=true;setBusy(true);setStatus('');
   const c=new AbortController();abort.current=c;
   try{
     const q=new URLSearchParams({limit:'30'});if(after!==undefined)q.set('after',String(after));
     const r=await fetch('/__diagnostics/integration/erp-stage-receipts?'+q,{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
     if(!r.ok)throw new Error('HTTP '+r.status);
     const result=await r.json();
     if(!Array.isArray(result.items))throw new Error('Biên nhận không hợp lệ');
     if(!c.signal.aborted){setRows(result.items);setNext(result.next_after??null);setStatus('Đã đọc metadata vùng cách ly; không phải sổ thanh toán.');}
   }catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối');}
   finally{active.current=false;if(!c.signal.aborted)setBusy(false);}
 }
 return <section><h3>Snapshot ERP cách ly (Auditor)</h3>
 <p>Chỉ hiển thị biên nhận và hạn dữ liệu. Không kích hoạt dữ liệu ERP, không thay đổi hạn mức hoặc thanh toán.</p>
 <fieldset disabled={busy}><label>Token Auditor<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);setRows([]);setNext(null);}}/></label>
 <button disabled={!token.trim()} onClick={()=>void load()}>Tải biên nhận</button><button disabled={next===null||!token.trim()} onClick={()=>void load(next??undefined)}>Trang tiếp</button><button onClick={()=>{setToken('');setRows([]);setNext(null);setStatus('');}}>Xóa phiên</button></fieldset>
 <div className="table-wrap"><table><thead><tr><th>Snapshot</th><th>Thời điểm dữ liệu (UTC)</th><th>Sự kiện</th><th>Độ mới lúc đọc</th><th>SHA-256</th></tr></thead><tbody>{rows.map(x=><tr key={x.id}><td>{x.id}</td><td>{new Date(x.as_of_unix_s*1000).toISOString()}</td><td>{x.event_count}</td><td>{x.fresh?'Còn hạn':'Hết hạn'}</td><td><code>{x.source_sha256}</code></td></tr>)}</tbody></table></div><p role="status">{status}</p></section>;
}
