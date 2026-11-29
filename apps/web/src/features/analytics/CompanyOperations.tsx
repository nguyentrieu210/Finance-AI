import {useEffect,useRef,useState} from 'react';

type Section=Record<string,number|null>;
type Report={definition:string;as_of:string;queue:Section;jobs:Section;reference:Section;reservations:Section;reconciliation:Section;external:Section;cost_status:string;active_time_status:string};
const groups=[
 ['queue','Hồ sơ',[['pending','Đang tồn'],['needs_input','Cần bổ sung'],['accounting_review','Kế toán đang xử lý'],['oldest_since_update_seconds','Tuổi tồn lâu nhất (giây)'],['unchanged_over_24h','Không cập nhật trên 24 giờ']]],
 ['jobs','Worker',[['queued','Chờ chạy'],['retry','Chờ thử lại'],['leased','Đang giữ lease'],['dead','Dead-letter'],['expired_lease','Lease hết hạn'],['ready_backlog','Có thể chạy ngay']]],
 ['reference','Dữ liệu tham chiếu',[['approved','Đã duyệt'],['expired_approved','Hết hạn'],['fresh_approved','Còn hạn']]],
 ['reservations','Hạn mức',[['active','Đang giữ'],['reserved_over_24h','RESERVED trên 24 giờ']]],
 ['reconciliation','Đối soát',[['unresolved','Chưa xử lý xong']]],
 ['external','DO/ERP',[['unknown_handoffs','Chưa xác minh'],['dispatch_pending','Chờ gửi']]],
] as const;

export function CompanyOperations(){
 const [token,setToken]=useState(''),[data,setData]=useState<Report>(),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
 const controller=useRef<AbortController|null>(null),active=useRef(false);
 useEffect(()=>()=>controller.current?.abort(),[]);
 async function load(){
  if(active.current||!token.trim())return;
  active.current=true;setBusy(true);setData(undefined);setStatus('');
  const c=new AbortController();controller.current=c;
  try{
   const res=await fetch('/__diagnostics/dashboard/company-operations',{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
   if(!res.ok)throw new Error('HTTP '+res.status);
   const v=await res.json() as Report;
   if(v.definition!=='company_operations_v1'||!Number.isFinite(Date.parse(v.as_of))||!groups.every(([k,,fields])=>fields.every(([field])=>{const n=v[k]?.[field];return (field==='oldest_since_update_seconds'&&n===null)||(typeof n==='number'&&Number.isSafeInteger(n)&&n>=0); })))throw new Error('Báo cáo không hợp lệ');
   if(!c.signal.aborted){setData(v);setStatus('Đã tải số liệu theo cùng thời điểm truy vấn.');}
  }catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối');}
  finally{active.current=false;if(!c.signal.aborted)setBusy(false);}
 }
 const alarms=data?[
  [data.jobs.dead,'Job dead-letter'],
  [data.jobs.expired_lease,'Lease hết hạn'],
  [data.reference.expired_approved,'Snapshot đã duyệt hết hạn'],
  [data.external.unknown_handoffs,'Bàn giao chưa xác minh'],
  [data.reconciliation.unresolved,'Đối soát chưa xử lý'],
  [data.queue.unchanged_over_24h,'Hồ sơ không cập nhật trên 24 giờ']
 ].filter(([n])=>typeof n==='number'&&n>0):[];
 return <section aria-labelledby="company-ops"><h3 id="company-ops">Điều hành doanh nghiệp (Auditor)</h3>
  <p>Cảnh báo theo số lượng thực tế. Mốc 24 giờ là chỉ báo theo dõi, không phải SLA đã phê duyệt; không tự giải phóng hạn mức.</p>
  <fieldset disabled={busy}><label>Token Auditor<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);setData(undefined);}}/></label><button disabled={!token.trim()} onClick={()=>void load()}>Làm mới</button><button onClick={()=>{setToken('');setData(undefined);setStatus('');}}>Xóa phiên</button></fieldset>
  <p role="status">{status}</p>
  {data&&<><p>Thời điểm: {data.as_of} (UTC)</p>
   <h4>Cảnh báo vận hành</h4>{alarms.length?<ul>{alarms.map(([n,label])=><li key={String(label)}>{label}: {n}</li>)}</ul>:<p>Không ghi nhận các cảnh báo trên tại thời điểm truy vấn.</p>}
   {groups.map(([key,title,fields])=><div key={key}><h4>{title}</h4><table><tbody>{fields.map(([field,label])=><tr key={field}><th scope="row">{label}</th><td>{data[key][field]??'—'}</td></tr>)}</tbody></table></div>)}
   <p>Chi phí: chưa có sổ chi phí được phê duyệt. Thời gian làm việc thực: chưa có nhật ký hoạt động đủ căn cứ.</p>
  </>}
 </section>;
}
