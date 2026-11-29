import {useEffect,useRef,useState} from 'react';
import {Button} from './Controls';
type DocumentRule={code:string;label:string;categories:string[];mode:'any'|'all';minimum:number;required:boolean;condition:{field:string;equals:string|boolean}|null};
type Stage={code:string;name:string;position_id:string;department_mode:'dossier'|'fixed'|'company';department_id:string|null;minimum:{amount:string;currency:string}|null};
type Directory={id:string;name:string;kind:'POSITION'|'DEPARTMENT'};
type Entry={id:string;code:string;version:number;name:string;description:string;kind:string;policy_id:string;archived:boolean;form_version_id:string|null;workflow_version_id:string|null;template_version_ids:string[];document_rules:DocumentRule[];approval_stages:Stage[]};
type Change=Omit<Entry,'id'|'version'>&{expected_version:number};
type Component={id:string;role:'FORM'|'WORKFLOW'|'TEMPLATE';name:string;version:number;format:string|null};
type Policy={id:string;name:string;state:string};
const blank=():Change=>({code:'',expected_version:0,name:'',description:'',kind:'PAYMENT',policy_id:'',archived:false,form_version_id:null,workflow_version_id:null,template_version_ids:[],document_rules:[],approval_stages:[]});
const kinds:Record<string,string>={PAYMENT:'Thanh toán',ADVANCE:'Tạm ứng',SETTLEMENT:'Quyết toán'};
async function api<T>(path:string,signal:AbortSignal,init:RequestInit={}){
 const r=await fetch(path,{...init,signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!r.ok)throw Error(r.status===403?'Cần quyền quản trị chính sách.':r.status===409?'Phiên bản hoặc chính sách nháp không còn hợp lệ.':'Lỗi yêu cầu ('+r.status+').');
 return await r.json() as T;
}
export function DossierTypeAdmin(){
 const [items,setItems]=useState<Entry[]>([]),[policies,setPolicies]=useState<Policy[]>([]),[draft,setDraft]=useState<Change>(blank);
 const [cursor,setCursor]=useState(''),[policyCursor,setPolicyCursor]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const [components,setComponents]=useState<Component[]>([]),[loadedPolicy,setLoadedPolicy]=useState('');
 const [directory,setDirectory]=useState<Directory[]>([]);
 const active=useRef<AbortController|null>(null),pending=useRef<{body:string;key:string}|null>(null);
 useEffect(()=>()=>active.current?.abort(),[]);
 async function run(task:(signal:AbortSignal)=>Promise<void>){
  if(active.current)return;const c=new AbortController();active.current=c;setBusy(true);setError('');
  try{await task(c.signal)}catch(e){if(!c.signal.aborted)setError((e as Error).message)}
  finally{if(active.current===c){active.current=null;if(!c.signal.aborted)setBusy(false)}}
 }
 async function list(signal:AbortSignal,after=''){
  const p=await api<{items:Entry[];next_after?:string}>('/product-api/dossier-types?'+new URLSearchParams({limit:'50',after}),signal);
  if(!signal.aborted){setItems(old=>after?[...old,...p.items]:p.items);setCursor(p.next_after??'')}
 }
 async function loadPolicies(signal:AbortSignal,after=''){
  const q=new URLSearchParams({limit:'100'});if(after)q.set('cursor',after);
  const p=await api<{items:Policy[];next_cursor?:string}>('/product-api/policies?'+q,signal);
  if(!signal.aborted){setPolicies(old=>after?[...old,...p.items.filter(x=>x.state==='DRAFT')]:p.items.filter(x=>x.state==='DRAFT'));setPolicyCursor(p.next_cursor??'')}
 }
 async function loadComponents(signal:AbortSignal,policy:string){
  if(!policy)return;
  const p=await api<{items:Component[]}>('/product-api/dossier-types/components?'+new URLSearchParams({policy_id:policy}),signal);
  if(!signal.aborted){setComponents(p.items);setLoadedPolicy(policy)}
 }
 function edit(e:Entry){const {id,version,...rest}=e;void id;setDraft({...rest,expected_version:version});setMessage('')}
 function patch(p:Partial<Change>){setDraft(v=>({...v,...p}));setMessage('')}
 function updateRule(index:number,change:Partial<DocumentRule>){patch({document_rules:draft.document_rules.map((r,i)=>i===index?{...r,...change}:r)})}
 function updateStage(i:number,change:Partial<Stage>){patch({approval_stages:draft.approval_stages.map((v,j)=>i===j?{...v,...change}:v)})}
 function moveStage(i:number,delta:number){const a=[...draft.approval_stages];const j=i+delta;if(j<0||j>=a.length)return;[a[i],a[j]]=[a[j],a[i]];patch({approval_stages:a})}
 function save(){void run(async signal=>{
  const body=JSON.stringify(draft);
  if(pending.current&&pending.current.body!==body)throw Error('Lệnh trước chưa rõ kết quả; thử lại đúng dữ liệu.');
  if(!pending.current)pending.current={body,key:crypto.randomUUID()};
  const receipt=await api<Entry>('/product-api/dossier-types',signal,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':pending.current.key},body});
  if(!signal.aborted){pending.current=null;edit(receipt);setMessage('Đã lưu phiên bản '+receipt.version+' của '+receipt.code);await list(signal)}
 })}
 const selectedPolicy=policies.some(p=>p.id===draft.policy_id);
 return <section className="nv-card nv-panel space-y-3">
  <p>Danh mục cấu hình nháp theo công ty. Chưa kích hoạt để lập hồ sơ.</p>
  <div className="nv-row"><Button disabled={busy} onClick={()=>void run(async s=>{await list(s);await loadPolicies(s)})}>Tải lại</Button><Button disabled={busy||!!pending.current} onClick={()=>{setDraft(blank());setMessage('')}}>＋ Loại hồ sơ mới</Button></div>
  {error&&<p role="alert" className="nv-org-error">{error}</p>}{message&&<p role="status">{message}</p>}
  <div className="nv-table"><table><thead><tr>{['Mã','Tên nghiệp vụ','Giao dịch lõi','Phiên bản','Trạng thái',''].map((s,i)=><th key={i}>{s}</th>)}</tr></thead><tbody>{items.map(e=><tr key={e.id}><td>{e.code}</td><td>{e.name}</td><td>{kinds[e.kind]??e.kind}</td><td>{e.version}</td><td>{e.archived?'Lưu trữ':'Nháp'}</td><td><Button disabled={busy||!!pending.current} onClick={()=>edit(e)}>Sửa</Button></td></tr>)}{!items.length&&<tr><td colSpan={6}>Chưa có loại hồ sơ được cấu hình.</td></tr>}</tbody></table></div>
  {cursor&&<Button disabled={busy} onClick={()=>void run(s=>list(s,cursor))}>Tải thêm loại hồ sơ</Button>}
  <form onSubmit={e=>{e.preventDefault();save()}}>
   <fieldset disabled={busy||!!pending.current} className="space-y-2">
    <div className="nv-row flex-wrap"><label>Mã loại hồ sơ<input required maxLength={64} pattern="[A-Z][A-Z0-9._-]{0,63}" disabled={draft.expected_version>0} value={draft.code} onChange={e=>patch({code:e.target.value.toUpperCase()})}/></label><label>Tên nghiệp vụ<input required maxLength={100} value={draft.name} onChange={e=>patch({name:e.target.value})}/></label>
    <label>Giao dịch lõi<select disabled={draft.expected_version>0} value={draft.kind} onChange={e=>patch({kind:e.target.value})}>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label></div>
    <label>Mô tả<input value={draft.description} maxLength={500} onChange={e=>patch({description:e.target.value})}/></label>
    <div className="nv-row"><label>Chính sách nháp<select required value={draft.policy_id} onChange={e=>{patch({policy_id:e.target.value,form_version_id:null,workflow_version_id:null,template_version_ids:[]});setComponents([]);setLoadedPolicy('')}}><option value="">Chọn chính sách</option>{draft.policy_id&&!selectedPolicy&&<option value={draft.policy_id} disabled>Chính sách hiện tại không còn là nháp</option>}{policies.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>{policyCursor&&<Button onClick={()=>void run(s=>loadPolicies(s,policyCursor))}>Tải thêm chính sách</Button>}</div>
    <div className="nv-row"><Button disabled={!selectedPolicy} onClick={()=>void run(s=>loadComponents(s,draft.policy_id))}>Tải phiên bản biểu mẫu và workflow</Button></div>
    {loadedPolicy===draft.policy_id&&loadedPolicy&&<>
      <label>Biểu mẫu<select value={draft.form_version_id??''} onChange={e=>patch({form_version_id:e.target.value||null})}><option value="">Chưa chọn</option>{draft.form_version_id&&!components.some(v=>v.id===draft.form_version_id)&&<option value={draft.form_version_id} disabled>Phiên bản đã lưu (không còn nháp)</option>}{components.filter(v=>v.role==='FORM').map(v=><option key={v.id} value={v.id}>{v.name} · v{v.version}</option>)}</select></label>
      <label>Workflow<select value={draft.workflow_version_id??''} onChange={e=>patch({workflow_version_id:e.target.value||null})}><option value="">Chưa chọn</option>{draft.workflow_version_id&&!components.some(v=>v.id===draft.workflow_version_id)&&<option value={draft.workflow_version_id} disabled>Phiên bản đã lưu (không còn nháp)</option>}{components.filter(v=>v.role==='WORKFLOW').map(v=><option key={v.id} value={v.id}>{v.name} · v{v.version}</option>)}</select></label>
      <div><strong>Bộ mẫu xuất (tối đa 32)</strong>{components.filter(v=>v.role==='TEMPLATE').map(v=><label key={v.id} className="nv-row"><input type="checkbox" checked={draft.template_version_ids.includes(v.id)} disabled={!draft.template_version_ids.includes(v.id)&&draft.template_version_ids.length>=32} onChange={e=>patch({template_version_ids:e.target.checked?[...draft.template_version_ids,v.id]:draft.template_version_ids.filter(id=>id!==v.id)})}/>{v.name} · v{v.version} · {v.format}</label>)}<Button onClick={()=>patch({template_version_ids:[]})}>Bỏ toàn bộ mẫu đã chọn</Button></div>
    </>}
    <p>Đã chọn: biểu mẫu {draft.form_version_id?'Có':'Chưa'} · workflow {draft.workflow_version_id?'Có':'Chưa'} · {draft.template_version_ids.length} mẫu xuất. Yêu cầu chứng từ bổ sung không thay thế chính sách đã chọn. Chỉ lưu cấu hình nháp, chưa kích hoạt.</p>
    <section className="space-y-2">
      <div className="nv-row"><strong>Yêu cầu chứng từ bổ sung theo nghiệp vụ</strong><Button disabled={draft.document_rules.length>=64} onClick={()=>patch({document_rules:[...draft.document_rules,{code:'',label:'',categories:[''],mode:'any',minimum:1,required:true,condition:null}]})}>＋ Yêu cầu</Button></div>
      {draft.document_rules.map((r,i)=><div key={i} className="nv-card nv-panel space-y-2">
        <div className="nv-row flex-wrap"><label>Mã<input required maxLength={64} value={r.code} onChange={e=>updateRule(i,{code:e.target.value.toUpperCase()})}/></label>
        <label>Tên yêu cầu<input required maxLength={100} value={r.label} onChange={e=>updateRule(i,{label:e.target.value})}/></label>
        <label>Loại chứng từ (mã, cách nhau bằng dấu phẩy)<input required value={r.categories.join(',')} onChange={e=>updateRule(i,{categories:e.target.value.toUpperCase().split(',').map(v=>v.trim())})}/></label></div>
        <div className="nv-row flex-wrap"><label>Nhóm<select value={r.mode} onChange={e=>updateRule(i,{mode:e.target.value==='all'?'all':'any'})}><option value="any">OR · chứng từ thay thế</option><option value="all">AND · đủ từng loại</option></select></label>
        <label>Số lượng tối thiểu<input type="number" min={1} max={64} required value={r.minimum||''} onChange={e=>updateRule(i,{minimum:Number(e.target.value)})}/></label>
        <label><input type="checkbox" checked={r.required} onChange={e=>updateRule(i,{required:e.target.checked})}/> Bắt buộc</label>
        <label><input type="checkbox" checked={r.condition!==null} onChange={e=>updateRule(i,{condition:e.target.checked?{field:'',equals:''}:null})}/> Có điều kiện</label></div>
        {r.condition&&<div className="nv-row flex-wrap"><label>Trường biểu mẫu<input required value={r.condition.field} onChange={e=>updateRule(i,{condition:{field:e.target.value,equals:r.condition!.equals}})}/></label>
          <label>Kiểu giá trị<select value={typeof r.condition.equals==='boolean'?'boolean':'text'} onChange={e=>updateRule(i,{condition:{field:r.condition!.field,equals:e.target.value==='boolean'?true:''}})}><option value="text">Văn bản / danh mục</option><option value="boolean">Có / không</option></select></label>
          <label>Bằng {typeof r.condition.equals==='boolean'?<select value={String(r.condition.equals)} onChange={e=>updateRule(i,{condition:{field:r.condition!.field,equals:e.target.value==='true'}})}><option value="true">Có</option><option value="false">Không</option></select>:<input required value={r.condition.equals} maxLength={128} onChange={e=>updateRule(i,{condition:{field:r.condition!.field,equals:e.target.value}})}/>}</label></div>}
        <Button onClick={()=>patch({document_rules:draft.document_rules.filter((_,j)=>j!==i)})}>Xóa yêu cầu khỏi bản nháp</Button>
      </div>)}
      <p>OR đếm số tài liệu khác nhau trong nhóm; AND cần đủ số lượng cho từng loại. Điều kiện thiếu dữ liệu xác minh được xem là chưa xác định. Chưa áp dụng vào preflight thực tế.</p>
    </section>
    <section className="space-y-2">
     <div className="nv-row"><strong>Phê duyệt nhiều cấp (cấu hình nháp)</strong><Button onClick={()=>void run(async signal=>{const r=await api<{items:Directory[]}>('/product-api/dossier-types/approval-directory',signal);if(!signal.aborted)setDirectory(r.items)})}>Tải chức vụ và phòng ban</Button><Button disabled={!draft.workflow_version_id||draft.approval_stages.length>=16} onClick={()=>patch({approval_stages:[...draft.approval_stages,{code:'',name:'',position_id:'',department_mode:'dossier',department_id:null,minimum:null}]})}>＋ Cấp</Button></div>
     {draft.approval_stages.map((v,i)=><div key={i} className="nv-card nv-panel space-y-2">
      <div className="nv-row flex-wrap"><strong>Cấp {i+1}</strong><Button disabled={i===0} onClick={()=>moveStage(i,-1)}>↑</Button><Button disabled={i===draft.approval_stages.length-1} onClick={()=>moveStage(i,1)}>↓</Button><Button onClick={()=>patch({approval_stages:draft.approval_stages.filter((_,j)=>j!==i)})}>Xóa cấp</Button></div>
      <div className="nv-row flex-wrap"><label>Mã<input required maxLength={64} value={v.code} onChange={e=>updateStage(i,{code:e.target.value.toUpperCase()})}/></label><label>Tên cấp<input required maxLength={100} value={v.name} onChange={e=>updateStage(i,{name:e.target.value})}/></label>
      <label>Chức vụ<select required value={v.position_id} onChange={e=>updateStage(i,{position_id:e.target.value})}><option value="">Chọn chức vụ</option>{v.position_id&&!directory.some(d=>d.id===v.position_id)&&<option value={v.position_id} disabled>Chức vụ đã lưu</option>}{directory.filter(d=>d.kind==='POSITION').map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <label>Phạm vi<select value={v.department_mode} onChange={e=>updateStage(i,{department_mode:e.target.value as Stage['department_mode'],department_id:null})}><option value="dossier">Phòng ban lập hồ sơ</option><option value="fixed">Phòng ban chỉ định</option><option value="company">Toàn công ty</option></select></label>
      {v.department_mode==='fixed'&&<label>Phòng ban<select required value={v.department_id??''} onChange={e=>updateStage(i,{department_id:e.target.value||null})}><option value="">Chọn phòng ban</option>{v.department_id&&!directory.some(d=>d.id===v.department_id)&&<option value={v.department_id} disabled>Phòng ban đã lưu</option>}{directory.filter(d=>d.kind==='DEPARTMENT').map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}</div>
      <div className="nv-row flex-wrap"><label><input type="checkbox" checked={v.minimum!==null} onChange={e=>updateStage(i,{minimum:e.target.checked?{amount:'',currency:'VND'}:null})}/> Chỉ áp dụng từ mức giá trị</label>{v.minimum&&<><label>Ngưỡng tối thiểu<input required inputMode="decimal" value={v.minimum.amount} onChange={e=>updateStage(i,{minimum:{...v.minimum!,amount:e.target.value}})}/></label><label>Tiền tệ<input required maxLength={3} value={v.minimum.currency} onChange={e=>updateStage(i,{minimum:{...v.minimum!,currency:e.target.value.toUpperCase()}})}/></label></>}</div>
     </div>)}
     <p>Thứ tự từ trên xuống. Không tự cấp quyền theo chức vụ, không tự phê duyệt. Chưa áp dụng vào hồ sơ thực tế.</p>
    </section>
    {draft.expected_version>0&&<label><input type="checkbox" checked={draft.archived} onChange={e=>patch({archived:e.target.checked})}/> Lưu trữ loại hồ sơ (giữ lịch sử)</label>}
   </fieldset>
   <Button type="submit" variant="primary" disabled={busy||(!pending.current&&(!draft.code||!draft.name.trim()||!selectedPolicy))}>{pending.current?'Thử lại lệnh lưu':'Lưu phiên bản nháp'}</Button>
   {pending.current&&!busy&&<Button onClick={()=>{pending.current=null;setDraft(blank());void run(s=>list(s))}}>Bỏ lệnh chờ và kiểm tra danh mục</Button>}
  </form>
 </section>
}
