import {useEffect,useRef,useState} from 'react';
type Row={group_key:string;department_code:string|null;review_episodes:number;distinct_cases:number;accepted_episodes:number;returned_episodes:number;elapsed_review_seconds:number;measured_episodes:number};
type Filter={start:string;end:string;dimension:string};
export function ReviewAttribution(){
 const [token,setToken]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[dimension,setDimension]=useState('department');
 const [rows,setRows]=useState<Row[]>([]),[filter,setFilter]=useState<Filter>(),[next,setNext]=useState<string>(),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
 const active=useRef(false),abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);
 function reset(){setRows([]);setNext(undefined);setFilter(undefined);}
 async function load(more=false){
  if(active.current||!token.trim())return;
  let q=filter;
  if(!more){
   const lo=new Date(start),hi=new Date(end);
   if(!Number.isFinite(lo.getTime())||!Number.isFinite(hi.getTime())||lo>=hi||hi.getTime()>Date.now()||hi.getTime()-lo.getTime()>366*86400000){setStatus('Khoảng thời gian không hợp lệ.');return;}
   q={start:lo.toISOString(),end:hi.toISOString(),dimension};
  }
  if(!q||(more&&!next))return;
  active.current=true;setBusy(true);const c=new AbortController();abort.current=c;
  try{
   const params=new URLSearchParams({...q,limit:'30'});if(more&&next)params.set('after',next);
   const response=await fetch('/__diagnostics/dashboard/review-attribution?'+params,{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
   if(!response.ok)throw new Error('HTTP '+response.status);
   const page=await response.json() as {items:Row[];next_after?:string;definition:string};
   if(page.definition!=='review_attribution_v1'||!Array.isArray(page.items))throw new Error('Báo cáo không hợp lệ');
   if(!c.signal.aborted){setRows(page.items);setNext(page.next_after??undefined);setFilter(q);setStatus('Đã tải chỉ tiêu có ghi nhận quyền truy cập.');}
  }catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối');}
  finally{active.current=false;if(!c.signal.aborted)setBusy(false);}
 }
 return <section><h3>KPI phòng ban và người xử lý (Auditor)</h3>
 <p>Phòng ban được chốt khi mở phiên kế toán. Dữ liệu cũ thiếu phân bổ được xếp UNKNOWN. Một hồ sơ có thể xuất hiện ở nhiều nhóm; không cộng số hồ sơ duy nhất giữa các nhóm. Thời gian từ mở đến quyết định là thời gian trôi qua, không phải giờ làm việc thực.</p>
 <fieldset disabled={busy}><label>Token Auditor<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);reset();}}/></label>
 <label>Từ (giờ thiết bị)<input type="datetime-local" value={start} onChange={e=>{setStart(e.target.value);reset();}}/></label>
 <label>Đến (không bao gồm)<input type="datetime-local" value={end} onChange={e=>{setEnd(e.target.value);reset();}}/></label>
 <label>Nhóm<select value={dimension} onChange={e=>{setDimension(e.target.value);reset();}}><option value="department">Phòng ban tại lúc mở review</option><option value="reviewer">Người xử lý (UUID)</option></select></label>
 <button disabled={!token.trim()||!start||!end} onClick={()=>void load()}>Tải KPI</button><button disabled={!next} onClick={()=>void load(true)}>Trang tiếp</button><button onClick={()=>{setToken('');reset();setStatus('');}}>Xóa phiên</button></fieldset>
 <p role="status">{status}</p>
 {filter&&<><p>{filter.start} – {filter.end} (UTC)</p><div className="table-wrap"><table><thead><tr><th>Nhóm</th><th>Phiên review</th><th>Hồ sơ duy nhất</th><th>Chấp nhận</th><th>Trả lại</th><th>Giây trôi qua</th><th>Phiên đo được</th></tr></thead><tbody>{rows.map(r=><tr key={r.group_key}><td>{r.department_code??r.group_key}</td><td>{r.review_episodes}</td><td>{r.distinct_cases}</td><td>{r.accepted_episodes}</td><td>{r.returned_episodes}</td><td>{r.measured_episodes?r.elapsed_review_seconds:'—'}</td><td>{r.measured_episodes}</td></tr>)}</tbody></table></div></>}
 </section>;
}
