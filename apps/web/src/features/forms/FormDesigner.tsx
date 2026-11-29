import {useEffect,useRef,useState} from 'react';
import type {components} from '../../generated/api';
type Form=components['schemas']['Form'];
type Field=components['schemas']['FormField'];
type Report={valid:boolean;fields:{key:string;visible:boolean;required:boolean;issue:string|null}[];unknown_fields:string[]};
type Version={id:string;row_id:string;policy_id:string;version:number;state:string;name:string;schema_hash:string;schema:unknown};
type Migration={from_version:number;to_version:number;renamed:[string,string][];dropped:string[];incompatible:string[];candidate_values:unknown;validation:Report};
const example:Field[]=[
 {path:'advance',label:'Có tạm ứng',type:'boolean',required:true,source_path:'request.advance',layout_row:0,layout_column:0,layout_width:12},
 {path:'amount',label:'Số tiền',type:'money',required:true,source_path:'request.amount',layout_row:1,layout_column:0,layout_width:6,condition_ref:'advance'},
 {path:'date',label:'Ngày đề nghị',type:'date',required:true,source_path:'request.date',layout_row:2,layout_column:0,layout_width:6},
];
const diag='/__diagnostics/forms';
export function FormDesigner(){
 const [token,setToken]=useState('');const [connected,setConnected]=useState(false);
 const [policy,setPolicy]=useState('');const [name,setName]=useState('');
 const [fields,setFields]=useState(JSON.stringify(example,null,2));const [values,setValues]=useState('{"advance":false,"date":"2035-01-01"}');
 const [items,setItems]=useState<Form[]>([]);const [selected,setSelected]=useState<Form|null>(null);
 const [version,setVersion]=useState('1');const [from,setFrom]=useState('1');const [to,setTo]=useState('2');const [reason,setReason]=useState('');
 const [report,setReport]=useState<Report|null>(null);const [exact,setExact]=useState<Version|null>(null);const [migration,setMigration]=useState<Migration|null>(null);
 const [busy,setBusy]=useState(false);const [status,setStatus]=useState('');
 const credential=useRef('');const abort=useRef<AbortController|null>(null);
 const retry=useRef<{fingerprint:string;id:string}|null>(null);
 useEffect(()=>()=>{abort.current?.abort();credential.current='';},[]);
 function reset(){setReport(null);setMigration(null);setExact(null);}
 async function call<T>(path:string,signal:AbortSignal,options:RequestInit={}){
  const response=await fetch(path,{...options,headers:{...options.headers,Authorization:'Bearer '+credential.current},
    credentials:'omit',cache:'no-store',redirect:'error',signal});
  if(!response.ok)throw new Error(response.status===409?'Phiên bản không còn khớp. Tải lại.':'HTTP '+response.status);
  return await response.json() as T;
 }
 async function run(task:(signal:AbortSignal)=>Promise<void>){
  if(busy||!credential.current)return;
  abort.current?.abort();const c=new AbortController();abort.current=c;setBusy(true);setStatus('');
  try{await task(c.signal);}catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối.');}
  finally{if(!c.signal.aborted)setBusy(false);}
 }
 async function list(signal:AbortSignal){
  const page=await call<{items:Form[]}>('/v1/forms?limit=100',signal);
  if(signal.aborted)return;if(!Array.isArray(page.items))throw new Error('Phản hồi không hợp lệ.');
  setItems(page.items);setConnected(true);setSelected(null);reset();setStatus('Đã tải biểu mẫu trong phạm vi được cấp quyền.');
 }
 function parseFields():Field[]{const f:unknown=JSON.parse(fields);if(!Array.isArray(f)||!f.length||f.length>256)throw new Error('Danh sách trường không hợp lệ.');return f as Field[];}
 function parseValues(){const v:unknown=JSON.parse(values);if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Dữ liệu mẫu phải là JSON object.');return v;}
 function number(raw:string){const n=Number(raw);if(!Number.isSafeInteger(n)||n<1)throw new Error('Version không hợp lệ.');return n;}
 function preview(){reset();void run(async signal=>{
  const result=await call<{validation:Report}>(diag+'/designer-preview',signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fields:parseFields(),values:parseValues()})});
  if(!signal.aborted){setReport(result.validation);setStatus('Đã kiểm tra schema và dữ liệu mẫu trên server.');}
 });}
 function save(revise:boolean){void run(async signal=>{
  const body=revise?{name,fields:parseFields(),reason}:{policy_id:policy,name,fields:parseFields()};
  if(revise&&(!selected||selected.state!=='DRAFT'||!reason.trim()))throw new Error('Chọn draft và lý do.');
  const path=revise?'/v1/forms/'+encodeURIComponent(selected!.id)+'/revise':'/v1/forms';
  const fingerprint=JSON.stringify([path,selected?.version,body]);
  if(retry.current?.fingerprint!==fingerprint)retry.current={fingerprint,id:crypto.randomUUID()};
  const headers:Record<string,string>={'Content-Type':'application/json','Idempotency-Key':retry.current.id};
  if(revise&&selected)headers['If-Finance-Version']='"v1:form:'+selected.id+':'+selected.version+'"';
  const receipt=await call<Form>(path,signal,{method:'POST',headers,body:JSON.stringify(body)});
  if(signal.aborted)return;
  if(receipt.state!=='DRAFT')throw new Error('Biên nhận không hợp lệ.');
  retry.current=null;await list(signal);if(!signal.aborted)setStatus('Đã lưu phiên bản DRAFT; chưa ban hành.');
 });}
 function loadVersion(){reset();void run(async signal=>{
  if(!selected)return;
  const result=await call<Version>(diag+'/'+encodeURIComponent(selected.id)+'/versions/'+number(version),signal);
  if(signal.aborted)return;if(result.id!==selected.id||result.version!==number(version))throw new Error('Sai phiên bản.');
  setExact(result);setStatus('Đã đọc phiên bản được chọn.');
 });}
 function migrate(){reset();void run(async signal=>{
  if(!selected)return;
  const result=await call<Migration>(diag+'/'+encodeURIComponent(selected.id)+'/migration-preview',signal,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({from_version:number(from),to_version:number(to),values:parseValues()})});
  if(!signal.aborted){setMigration(result);setReport(result.validation);setStatus('Chỉ mô phỏng; không cập nhật hồ sơ.');}
 });}
 function clear(){abort.current?.abort();credential.current='';retry.current=null;setConnected(false);setToken('');setItems([]);setSelected(null);setBusy(false);reset();setStatus('Đã ngắt.');}
 return <section className="space-y-2">
  <div className="flex flex-wrap items-end gap-2"><label>Token PolicyAdmin<input type="password" autoComplete="off" value={token} disabled={connected||busy} onChange={e=>setToken(e.target.value)}/></label>
    <button disabled={connected||busy||!token.trim()} onClick={()=>{credential.current=token.trim();setToken('');void run(list);}}>Kết nối</button>
    <button disabled={!connected||busy} onClick={()=>void run(list)}>Tải lại</button><button onClick={clear}>Ngắt</button></div>
  <fieldset disabled={!connected||busy} className="space-y-2">
    <label>Policy UUID<input value={policy} onChange={e=>setPolicy(e.target.value)}/></label><label>Tên biểu mẫu<input value={name} onChange={e=>setName(e.target.value)}/></label>
    <label>Danh sách trường (JSON)<textarea rows={12} value={fields} maxLength={65536} onChange={e=>{setFields(e.target.value);reset();}}/></label>
    <label>Dữ liệu mẫu để kiểm tra<textarea rows={4} value={values} maxLength={262144} onChange={e=>{setValues(e.target.value);reset();}}/></label>
    <div className="flex gap-2"><button onClick={preview}>Kiểm tra schema và giá trị</button><button disabled={!name.trim()||!policy.trim()} onClick={()=>save(false)}>Lưu draft mới</button></div>
  </fieldset>
  {report&&<div><p>{report.valid?'Dữ liệu mẫu hợp lệ':'Dữ liệu mẫu còn lỗi'}</p>{report.unknown_fields.length>0&&<p>Trường ngoài schema: {report.unknown_fields.join(', ')}</p>}
  <div className="table-wrap"><table><thead><tr><th>Trường</th><th>Hiển thị</th><th>Bắt buộc</th><th>Lỗi</th></tr></thead><tbody>{report.fields.map(f=><tr key={f.key}><td>{f.key}</td><td>{f.visible?'Có':'Ẩn'}</td><td>{f.required?'Có':'Không'}</td><td>{f.issue??'—'}</td></tr>)}</tbody></table></div></div>}
  <div className="table-wrap"><table><thead><tr><th>Tên</th><th>Version</th><th>State</th><th>Schema hash</th><th/></tr></thead><tbody>{items.map(row=><tr key={row.id}><td>{row.name}</td><td>{row.version}</td><td>{row.state}</td><td><code>{row.schema_hash.slice(0,16)}…</code></td>
   <td><button disabled={busy} onClick={()=>{setSelected(row);setPolicy(row.policy_id);setName(row.name);setVersion(String(row.version));reset();}}>Chọn</button></td></tr>)}</tbody></table></div>
  {selected&&<fieldset disabled={busy} className="space-y-2">
   <p>Đang chọn {selected.name} · v{selected.version}</p>
   <label>Version cần đọc<input value={version} onChange={e=>setVersion(e.target.value)}/></label><button onClick={loadVersion}>Đọc schema</button>
   <label>Từ version<input value={from} onChange={e=>setFrom(e.target.value)}/></label><label>Đến version<input value={to} onChange={e=>setTo(e.target.value)}/></label>
   <button onClick={migrate}>Mô phỏng chuyển version</button>
   {selected.state==='DRAFT'&&<><label>Lý do sửa draft<input value={reason} onChange={e=>setReason(e.target.value)}/></label><button disabled={!reason.trim()||!name.trim()} onClick={()=>save(true)}>Lưu phiên bản draft tiếp theo</button></>}
  </fieldset>}
  {exact&&<pre className="whitespace-pre-wrap break-words">{JSON.stringify(exact.schema,null,2)}</pre>}
  {migration&&<div><p>Chuyển v{migration.from_version} → v{migration.to_version}</p><p>Đổi tên: {migration.renamed.map(x=>x.join(' → ')).join(', ')||'—'}</p><p>Bỏ: {migration.dropped.join(', ')||'—'}</p><p>Không tương thích: {migration.incompatible.join(', ')||'—'}</p><pre>{JSON.stringify(migration.candidate_values,null,2)}</pre></div>}
  <p role="status">{status}</p>
 </section>;
}
