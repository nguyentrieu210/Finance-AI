import {useEffect,useRef,useState} from 'react';
type Attempt={event_type:string;finished_attempts:number;succeeded:number;unsuccessful:number;measured_attempts:number;elapsed_seconds:number};
type Control={definition:string;rule_cases:Record<string,number>;work:{started:number;measured:number;unmeasured:number;declared_seconds:number|null}};
type Category={category:string;episodes:number;distinct_cases:number};
type Report={definition:string;start:string;end_exclusive:string;attempts:Attempt[];ocr:{runs:number;pages:number};cost_status:string};
export function ProcessingPeriod(){
 const [token,setToken]=useState(''),[start,setStart]=useState(''),[end,setEnd]=useState(''),[report,setReport]=useState<Report>(),[categories,setCategories]=useState<Category[]>([]),[control,setControl]=useState<Control>(),[busy,setBusy]=useState(false),[status,setStatus]=useState('');
 const active=useRef(false),abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);
 async function load(){
  if(active.current||!token.trim())return;
  const lo=new Date(start),hi=new Date(end);
  if(!Number.isFinite(lo.getTime())||!Number.isFinite(hi.getTime())||lo>=hi||hi.getTime()>Date.now()||hi.getTime()-lo.getTime()>366*86400000){setStatus('Khoảng thời gian không hợp lệ.');return;}
  active.current=true;setBusy(true);setReport(undefined);const c=new AbortController();abort.current=c;
  try{
   const q=new URLSearchParams({start:lo.toISOString(),end:hi.toISOString()});
   const res=await fetch('/__diagnostics/dashboard/processing-period?'+q,{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
   if(!res.ok)throw new Error('HTTP '+res.status);
   const value=await res.json() as Report;
   const reasonResponse=await fetch('/__diagnostics/dashboard/return-categories?'+q,{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
   if(!reasonResponse.ok)throw new Error('Không đọc được nguyên nhân trả lại: '+reasonResponse.status);
   const reasons=await reasonResponse.json() as Category[];
   if(!Array.isArray(reasons))throw new Error('Danh mục không hợp lệ');
   const controlResponse=await fetch('/__diagnostics/dashboard/control-period?'+q,{headers:{Authorization:'Bearer '+token.trim()},cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
   if(!controlResponse.ok)throw new Error('Không đọc được chỉ tiêu kiểm soát: '+controlResponse.status);
   const controls=await controlResponse.json() as Control;
   if(controls.definition!=='observed_control_period_v1'||!controls.rule_cases||!controls.work)throw new Error('Chỉ tiêu kiểm soát không hợp lệ');
   if(value.definition!=='processing_observed_v1'||!Array.isArray(value.attempts)||!value.ocr)throw new Error('Báo cáo không hợp lệ');
   if(!c.signal.aborted){setReport(value);setCategories(reasons);setControl(controls);setStatus('Đã tải số liệu ghi nhận theo kỳ.');}
  }catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối');}
  finally{active.current=false;if(!c.signal.aborted)setBusy(false);}
 }
 return <section><h3>Thông lượng Worker và OCR (Auditor)</h3>
 <p>Chỉ tính các lần chạy đã kết thúc trong kỳ, có thể gồm nhiều lần thử lại. Thời gian trôi qua của attempt không phải CPU time, giờ công hoặc chi phí AI.</p>
 <fieldset disabled={busy}><label>Token Auditor<input type="password" autoComplete="off" value={token} onChange={e=>{setToken(e.target.value);setReport(undefined);}}/></label>
 <label>Từ (giờ thiết bị)<input type="datetime-local" value={start} onChange={e=>{setStart(e.target.value);setReport(undefined);}}/></label>
 <label>Đến (không bao gồm)<input type="datetime-local" value={end} onChange={e=>{setEnd(e.target.value);setReport(undefined);}}/></label>
 <button disabled={!token.trim()||!start||!end} onClick={()=>void load()}>Tải số liệu</button><button onClick={()=>{setToken('');setReport(undefined);setStatus('');}}>Xóa phiên</button></fieldset>
 <p role="status">{status}</p>
 {report&&<><p>{report.start} – {report.end_exclusive} (UTC)</p><p>OCR: {report.ocr.runs} lượt, {report.ocr.pages} trang. Chi phí: chưa có sổ chi phí xác minh.</p>
 <div className="table-wrap"><table><thead><tr><th>Loại việc</th><th>Attempt kết thúc</th><th>Thành công</th><th>Không thành công</th><th>Đo được</th><th>Giây trôi qua</th></tr></thead><tbody>{report.attempts.map(x=><tr key={x.event_type}><td>{x.event_type}</td><td>{x.finished_attempts}</td><td>{x.succeeded}</td><td>{x.unsuccessful}</td><td>{x.measured_attempts}</td><td>{x.measured_attempts?x.elapsed_seconds:'—'}</td></tr>)}</tbody></table></div><h4>Nguyên nhân trả hồ sơ đã ghi nhận</h4><p>UNKNOWN: chưa được phân loại. Một hồ sơ có thể thuộc nhiều nhóm nguyên nhân qua các lần trả.</p><table><thead><tr><th>Nhóm nguyên nhân</th><th>Lượt trả</th><th>Hồ sơ duy nhất</th></tr></thead><tbody>{categories.map(x=><tr key={x.category}><td>{x.category}</td><td>{x.episodes}</td><td>{x.distinct_cases}</td></tr>)}</tbody></table>{control&&<><h4>Kết quả kiểm soát theo lần Preflight cuối trong kỳ</h4><p>Chỉ số FAIL có bằng chứng là kết quả kiểm tra, không phải kết luận vi phạm pháp lý. Không coi UNKNOWN hoặc ERROR là PASS.</p><table><tbody>{Object.entries(control.rule_cases).map(([key,value])=><tr key={key}><th scope="row">{key}</th><td>{value}</td></tr>)}</tbody></table><h4>Phiên làm việc khai báo</h4><p>Đã mở: {control.work.started}; đo được: {control.work.measured}; chưa đo được: {control.work.unmeasured}; giây khai báo: {control.work.declared_seconds??'—'}. Không dùng làm căn cứ chấm công thực tế.</p></>}</>}
 </section>;
}
