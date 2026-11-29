import {useEffect,useRef,useState} from 'react';
const categories=[['MISSING_DOCUMENT','Thiếu chứng từ'],['DATA_MISMATCH','Sai lệch dữ liệu'],['POLICY_REQUIREMENT','Yêu cầu chính sách'],['FINANCIAL_CONTROL','Kiểm soát tài chính'],['EXTERNAL_RECONCILIATION','Đối soát bên ngoài'],['OTHER','Khác']] as const;
export function ReturnClassification(){
 const [token,setToken]=useState(''),[review,setReview]=useState(''),[category,setCategory]=useState<string>('MISSING_DOCUMENT'),[status,setStatus]=useState(''),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const pending=useRef<{review:string;category:string}|null>(null),active=useRef(false),abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);
 async function save(){
  if(active.current||!token.trim())return;
  if(!pending.current){
   if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(review))return;
   pending.current={review,category};
  }
  const cmd=pending.current;active.current=true;setBusy(true);setUncertain(true);
  const c=new AbortController();abort.current=c;
  try{
   const response=await fetch('/__diagnostics/reviews/'+encodeURIComponent(cmd.review)+'/return-category',{method:'POST',headers:{Authorization:'Bearer '+token.trim(),'Content-Type':'application/json'},body:JSON.stringify({category:cmd.category}),cache:'no-store',credentials:'omit',redirect:'error',signal:c.signal});
   if(!response.ok){if(response.status<500&&response.status!==429){pending.current=null;setUncertain(false);}throw new Error('HTTP '+response.status);}
   const result=await response.json();
   if(!result.id||result.review_id!==cmd.review||result.category!==cmd.category)throw new Error('Biên nhận không hợp lệ');
   pending.current=null;setUncertain(false);if(!c.signal.aborted)setStatus('Đã ghi phân loại bất biến '+result.id);
  }catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối');}
  finally{active.current=false;if(!c.signal.aborted)setBusy(false);}
 }
 return <section><h3>Phân loại lý do trả hồ sơ (Accountant)</h3><p>Chỉ kế toán ra quyết định trả được ghi nhóm nguyên nhân một lần. Không thay đổi quyết định gốc; danh mục là quy ước báo cáo dự thảo.</p>
 <fieldset disabled={busy||uncertain}><label>Token Accountant<input type="password" autoComplete="off" value={token} onChange={e=>setToken(e.target.value)}/></label>
 <label>UUID phiên review đã trả<input value={review} onChange={e=>setReview(e.target.value)}/></label>
 <label>Nhóm nguyên nhân<select value={category} onChange={e=>setCategory(e.target.value)}>{categories.map(([k,label])=><option key={k} value={k}>{label}</option>)}</select></label>
 <button disabled={!token.trim()||!review.trim()} onClick={()=>void save()}>Ghi phân loại</button><button onClick={()=>{setToken('');setReview('');setStatus('');}}>Xóa phiên</button></fieldset>
 {uncertain&&<button disabled={busy} onClick={()=>void save()}>Thử lại cùng nội dung</button>}<p role="status">{status}</p></section>;
}
