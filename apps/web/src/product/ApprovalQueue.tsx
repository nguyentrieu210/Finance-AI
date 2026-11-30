import {Select,Textarea,Input} from '../ui-kit';
import {useEffect,useRef,useState} from 'react';
import {Button} from './Controls';

type Item={dossier_id:string;code:string;type_name:string;revision_id:string;version:number;check_id:string;digest:string;amount:string;held_amount:string;approval_basis:string;currency:string;stage_code:string;stage_name:string;stage_order:number;stage_count:number};
type Detail={digest:string;checks:{key:string;outcome:string;severity:string;detail:string}[];documents:{id:string;kind:string;mime:string;bytes:number}[];declared_values:Record<string,unknown>|null;declared_values_verified:boolean};
type Page={items:Item[];next_after:string|null};
type Pending={item:Item;key:string;body:string};
export function ApprovalQueue(){
 const [page,setPage]=useState<Page>(),[after,setAfter]=useState(''),[back,setBack]=useState<string[]>([]),[selected,setSelected]=useState<Item>(),[decision,setDecision]=useState(''),[reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[uncertain,setUncertain]=useState(false);
 const [detail,setDetail]=useState<Detail>();
 const active=useRef<AbortController|null>(null),pending=useRef<Pending|null>(null);
 useEffect(()=>()=>{active.current?.abort();active.current=null},[]);
 async function run(task:(signal:AbortSignal)=>Promise<void>){
  if(active.current)return;const c=new AbortController();active.current=c;setBusy(true);setError('');
  try{await task(c.signal)}catch(e){if(!c.signal.aborted)setError((e as Error).message)}
  finally{if(active.current===c){active.current=null;setBusy(false)}}
 }
 async function load(signal:AbortSignal,cursor=''){
  const q=new URLSearchParams({limit:'50'});if(cursor)q.set('after',cursor);
  const r=await fetch('/product-api/approvals?'+q,{signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(!r.ok)throw Error(r.status===403?'Bạn chưa được cấp quyền phê duyệt tài chính.':'Không tải được hàng đợi ('+r.status+').');
  const p=await r.json() as Page;
  if(!signal.aborted){setPage(p);setAfter(cursor);setSelected(undefined);setDetail(undefined);setConfirmed(false)}
 }
 useEffect(()=>{void run(s=>load(s))},[]);
 function choose(i:Item){
  setSelected(i);setDetail(undefined);setDecision('');setReason('');setConfirmed(false);setMessage('');
  void run(async signal=>{
   const response=await fetch('/product-api/approvals/'+encodeURIComponent(i.dossier_id)+'/detail?'+new URLSearchParams({digest:i.digest}),{signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
   if(!response.ok)throw Error('Không tải được chi tiết duyệt ('+response.status+').');
   const data=await response.json() as Detail;
   if(data.digest!==i.digest||data.declared_values_verified!==false)throw Error('Chi tiết revision không hợp lệ.');
   if(!signal.aborted)setDetail(data);
  })
 }
 function save(){void run(async signal=>{
  if(!pending.current){
   if(!selected||detail?.digest!==selected.digest||!confirmed||!decision||!reason.trim())return;
   pending.current={item:selected,key:crypto.randomUUID(),body:JSON.stringify({digest:selected.digest,stage_code:selected.stage_code,decision,reason:reason.trim()})};
  }
  const p=pending.current;setUncertain(true);
  const r=await fetch('/product-api/approvals/'+encodeURIComponent(p.item.dossier_id)+'/decide',{method:'POST',signal,credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','Idempotency-Key':p.key},body:p.body});
  if(!r.ok)throw Error(r.status===409?'Hồ sơ hoặc dữ liệu xác minh đã thay đổi; cần kiểm tra lại.':r.status===403?'Bạn không còn quyền ở cấp này.':'Chưa xác nhận được kết quả ('+r.status+').');
  const receipt=await r.json() as {id:string;recorded:boolean};
  if(!receipt.id||!receipt.recorded)throw Error('Biên nhận không hợp lệ.');
  if(!signal.aborted){pending.current=null;setUncertain(false);setMessage('Đã ghi quyết định · '+receipt.id);setBack([]);await load(signal)}
 })}
 return <section className="nv-card nv-panel space-y-2">
  <div className="nv-row"><Button disabled={busy||uncertain} onClick={()=>void run(async s=>{setBack([]);await load(s)})}>Làm mới</Button><strong>Hồ sơ chờ phê duyệt bổ sung</strong></div>
  {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  <div className="nv-table"><table><thead><tr><th>Mã hồ sơ</th><th>Nghiệp vụ</th><th>Giá trị xét duyệt</th><th>Cấp hiện tại</th><th/></tr></thead><tbody>{page?.items.map(i=><tr key={i.dossier_id}><td>{i.code}</td><td>{i.type_name}</td><td>{i.amount} {i.currency}</td><td>{i.stage_name} ({i.stage_order}/{i.stage_count})</td><td><Button disabled={busy||uncertain} onClick={()=>choose(i)}>Xem thông tin duyệt</Button></td></tr>)}{page&&!page.items.length&&<tr><td colSpan={5}>Không có hồ sơ thuộc quyền duyệt trong trang đã quét.</td></tr>}</tbody></table></div>
  <div className="nv-row"><Button disabled={busy||uncertain||!back.length} onClick={()=>void run(async s=>{await load(s,back.at(-1)??'');setBack(v=>v.slice(0,-1))})}>Trang trước</Button><Button disabled={busy||uncertain||!page?.next_after} onClick={()=>void run(async s=>{const next=page?.next_after;if(next){await load(s,next);setBack(v=>[...v,after])}})}>Trang tiếp theo</Button></div>
  {selected&&<form onSubmit={e=>{e.preventDefault();save()}} className="space-y-2"><fieldset disabled={busy||uncertain} className="space-y-2"><strong>{selected.code} · {selected.stage_name}</strong><p>Revision {selected.revision_id} · phiên bản {selected.version} · Preflight {selected.check_id}</p>
   <p>Giá trị xét duyệt: {selected.amount} {selected.currency}. Giữ hạn mức: {selected.held_amount} {selected.currency}. Chỉ ghi quyết định bổ sung; chưa phải xác nhận thanh toán.</p>
   {detail&&<><details open><summary>Kết quả Preflight</summary><div className="nv-table"><table><thead><tr><th>Quy tắc</th><th>Kết quả</th><th>Mức độ</th></tr></thead><tbody>{detail.checks.map(c=><tr key={c.key}><td>{c.key}</td><td>{c.outcome}</td><td>{c.severity} · {c.detail}</td></tr>)}</tbody></table></div></details>
   <details><summary>Chứng từ đã ghi nhận ({detail.documents.length})</summary><div className="nv-table"><table><tbody>{detail.documents.map(d=><tr key={d.id}><td>{d.kind}</td><td>{d.mime}</td><td>{d.bytes} byte</td><td>{d.id}</td></tr>)}</tbody></table></div></details>
   <details><summary>Giá trị người lập khai báo (chưa xác minh)</summary><pre className="overflow-auto whitespace-pre-wrap">{JSON.stringify(detail.declared_values,null,2)}</pre></details></>}
   {!detail&&<p role="status">Chưa tải được dữ liệu kiểm tra; không thể ghi quyết định.</p>}
   <label>Quyết định<Select required value={decision} onChange={e=>{setDecision(e.target.value);setConfirmed(false)}}><option value="">Chọn</option><option value="APPROVE">Đồng ý</option><option value="RETURN">Yêu cầu sửa revision</option><option value="REJECT">Không đồng ý revision</option></Select></label>
   <label>Lý do<Textarea required maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false)}}/></label>
   <label><Input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Tôi đã kiểm tra hồ sơ và xác nhận quyết định trên đúng revision này.</label></fieldset>
   <Button type="submit" variant="primary" disabled={busy||(!uncertain&&(!detail||!confirmed||!decision||!reason.trim()))}>{uncertain?'Thử lại cùng yêu cầu':'Ghi quyết định'}</Button>
   {uncertain&&!busy&&<Button onClick={()=>{pending.current=null;setUncertain(false);setBack([]);void run(s=>load(s))}}>Kiểm tra lại hàng đợi</Button>}
  </form>}
 </section>
}
