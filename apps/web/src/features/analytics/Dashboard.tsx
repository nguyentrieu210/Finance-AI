import { useEffect, useRef, useState } from 'react';
import {ReturnClassification} from './ReturnClassification';
import {ProcessingPeriod} from './ProcessingPeriod';
import {ReviewAttribution} from './ReviewAttribution';
import {CompanyOperations} from './CompanyOperations';
import type { components } from '../../generated/api';
type Metric = components['schemas']['Metric'];

function CompanyReviewPeriod(){
  const [token,setToken]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState('');
  const [busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const [report,setReport]=useState<{start:string;end_exclusive:string;definition:string;counts:Record<string,number>}>();
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  async function load(){
    if(busy||!token.trim()||!start||!end)return;
    // Local date-time inputs are explicitly converted to UTC with the browser timezone.
    const lo=new Date(start),hi=new Date(end);
    if(!Number.isFinite(lo.getTime())||!Number.isFinite(hi.getTime())||lo>=hi||hi.getTime()-lo.getTime()>366*86400000||hi.getTime()>Date.now()){setMessage('Khoảng thời gian không hợp lệ; tối đa 366 ngày, không vượt hiện tại.');return;}
    const c=new AbortController();controller.current?.abort();controller.current=c;
    setBusy(true);setReport(undefined);setMessage('');
    try{
      const q=new URLSearchParams({start:lo.toISOString(),end:hi.toISOString()});
      const response=await fetch('/__diagnostics/dashboard/company-review-period?'+q,{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const value=await response.json();
      const names=['accepted_cases','returned_cases','accepted_without_recorded_return','accepted_after_recorded_return'];
      if(value.definition!=='recorded_review_decisions_v1'||!names.every(k=>Number.isSafeInteger(value.counts?.[k])&&value.counts[k]>=0))throw new Error('Báo cáo không hợp lệ');
      if(!c.signal.aborted){setReport(value);setMessage('Đã tải báo cáo có audit access.');}
    }catch(e){if(!c.signal.aborted)setMessage(e instanceof Error?e.message:'Không tải được báo cáo');}
    finally{if(!c.signal.aborted)setBusy(false);}
  }
  async function exportCsv(){
    if(busy||!token.trim()||!report)return;
    const c=new AbortController();controller.current?.abort();controller.current=c;
    setBusy(true);
    try{
      const q=new URLSearchParams({start:report.start,end:report.end_exclusive});
      const response=await fetch('/__diagnostics/dashboard/company-review-period/export?'+q,{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const hash=response.headers.get('x-finance-export-sha256'),receipt=response.headers.get('x-finance-export-receipt');
      if(!hash||!receipt||!/^text\/csv\b/.test(response.headers.get('content-type')??''))throw new Error('Biên nhận không hợp lệ');
      const bytes=await response.arrayBuffer();
      if(bytes.byteLength>65536)throw new Error('CSV quá lớn');
      const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
      if(digest!==hash)throw new Error('SHA-256 không khớp');
      if(c.signal.aborted)return;
      const url=URL.createObjectURL(new Blob([bytes],{type:'text/csv;charset=utf-8'}));
      try{const link=document.createElement('a');link.href=url;link.download='finance-review-kpi.csv';link.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      setMessage('Đã xuất báo cáo tính lại theo cùng bộ lọc, biên nhận '+receipt);
    }catch(e){if(!c.signal.aborted)setMessage(e instanceof Error?e.message:'Xuất thất bại');}
    finally{if(!c.signal.aborted)setBusy(false);}
  }
  return <section><h3>Báo cáo quyết định theo kỳ (Auditor)</h3>
    <p>Thống kê hồ sơ duy nhất từ lịch sử quyết định đã ghi nhận; không suy diễn thời gian làm việc hoặc tỷ lệ duyệt lần đầu khi thiếu lịch sử.</p>
    <fieldset disabled={busy}>
    <label>Token Auditor<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);setReport(undefined);}}/></label>
    <label>Từ (giờ thiết bị)<input type="datetime-local" value={start} onChange={e=>setStart(e.target.value)}/></label>
    <label>Đến (không bao gồm)<input type="datetime-local" value={end} onChange={e=>setEnd(e.target.value)}/></label>
    <button disabled={!token.trim()||!start||!end} onClick={()=>void load()}>Tải báo cáo</button>
    <button disabled={!report||!token.trim()} onClick={()=>void exportCsv()}>Xuất CSV theo kỳ đã tải</button>
    <button onClick={()=>{setToken('');setReport(undefined);setMessage('');}}>Xóa phiên</button>
    </fieldset>
    <p role="status">{message}</p>
    {report&&<><p>{report.start} — {report.end_exclusive} (UTC)</p><table><thead><tr><th>Chỉ tiêu</th><th>Số hồ sơ</th></tr></thead><tbody>
      <tr><td>Chấp nhận</td><td>{report.counts.accepted_cases}</td></tr>
      <tr><td>Trả lại</td><td>{report.counts.returned_cases}</td></tr>
      <tr><td>Chấp nhận chưa ghi nhận lần trả lại trước đó</td><td>{report.counts.accepted_without_recorded_return}</td></tr>
      <tr><td>Chấp nhận sau lần trả lại đã ghi nhận</td><td>{report.counts.accepted_after_recorded_return}</td></tr>
    </tbody></table></>}
  </section>;
}

export function Dashboard() {
  const [token,setToken]=useState(''); const [connected,setConnected]=useState(false);
  const [busy,setBusy]=useState(false); const [items,setItems]=useState<Metric[]>([]);
  const [status,setStatus]=useState('Chưa kết nối.'); const credential=useRef('');
  const abort=useRef<AbortController|null>(null);
  useEffect(()=>()=>{abort.current?.abort();credential.current='';},[]);
  async function load(){
    if(!credential.current||busy)return; abort.current?.abort();const controller=new AbortController();abort.current=controller;setBusy(true);setStatus('Đang tải metric hiện trạng...');
    try{const response=await fetch('/v1/dashboard?limit=50',{headers:{Authorization:'Bearer '+credential.current},cache:'no-store',credentials:'omit',signal:controller.signal});
      if(!response.ok){if(response.status===401||response.status===403){credential.current='';setConnected(false);}throw new Error(String(response.status));}
      const page=await response.json() as {items:Metric[]};if(!Array.isArray(page.items))throw new Error('invalid');setItems(page.items);setConnected(true);setStatus('Đã tải metric có thể chứng minh từ trạng thái hiện tại.');
    }catch{if(!controller.signal.aborted){setItems([]);setStatus('Không tải được dashboard.');}}finally{if(!controller.signal.aborted)setBusy(false);}
  }
  function clear(){abort.current?.abort();credential.current='';setToken('');setConnected(false);setBusy(false);setItems([]);setStatus('Đã ngắt kết nối.');}
  return <section aria-labelledby="dashboard-title"><h2 id="dashboard-title">Dashboard vận hành</h2>
    <p>KPI duyệt lần đầu chỉ hiển thị khi hồ sơ đã duyệt có lịch sử quyết định đầy đủ; tuổi hàng đợi tính từ lần cập nhật cuối, không phải thời gian xử lý thực. Rule thiếu evidence hoặc chưa chạy check hiện hành được hiển thị riêng.</p>
    <label htmlFor="dashboard-token">Token Requester sandbox</label><div className="actions"><input id="dashboard-token" type="password" autoComplete="off" maxLength={16384} value={token} disabled={busy||connected} onChange={e=>setToken(e.target.value)}/>
      <button className="primary" disabled={busy||connected||!token.trim()} onClick={()=>{credential.current=token.trim();setToken('');void load();}}>Kết nối</button><button disabled={busy} onClick={clear}>Ngắt kết nối</button></div>
    <p role="status">{status}</p><div className="table-wrap"><table><thead><tr><th>Metric</th><th>Giá trị</th><th>Đơn vị</th><th>Mẫu số</th><th>As of</th></tr></thead>
      <tbody>{items.map(row=><tr key={row.name}><td>{row.name}</td><td>{row.value}</td><td>{row.unit}</td><td>{row.denominator ?? '—'}</td><td>{row.as_of}</td></tr>)}</tbody></table></div>
    <div className="actions"><button disabled={!connected||busy} onClick={()=>void load()}>Làm mới</button></div>
  <CompanyReviewPeriod/>
  <CompanyOperations/>
  <ReviewAttribution/>
  <ProcessingPeriod/>
  <ReturnClassification/>
  </section>;
}
