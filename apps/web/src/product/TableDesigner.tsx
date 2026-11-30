import {useEffect,useRef,useState} from 'react';
import {Button} from './Controls';
type Column={id:string;key:string;label:string;type:'text'|'decimal';required:boolean};
type Calculation={id:string;target:string;op:'add'|'subtract'|'multiply';left:string;right:string;total:boolean};
type Row={id:string;values:Record<string,string>};
type Preview={preview_only:boolean;rows:{id:string;calculated:Record<string,string>}[];totals:Record<string,string>};
const uid=()=>crypto.randomUUID();
const validKey=(s:string)=>/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(s);
export function TableDesigner(){
 const [columns,setColumns]=useState<Column[]>(()=>[{id:uid(),key:'quantity',label:'Số lượng',type:'decimal',required:true},{id:uid(),key:'unit_price',label:'Đơn giá',type:'decimal',required:true}]);
 const [calculations,setCalculations]=useState<Calculation[]>(()=>[{id:uid(),target:'amount',op:'multiply',left:'quantity',right:'unit_price',total:true}]);
 const [rows,setRows]=useState<Row[]>(()=>[{id:uid(),values:{}}]);
 const [preview,setPreview]=useState<Preview>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const active=useRef<AbortController|null>(null);
 const [policies,setPolicies]=useState<{id:string;name:string;state:string}[]>([]),[policy,setPolicy]=useState(''),[name,setName]=useState(''),[saved,setSaved]=useState('');
 const [policyCursor,setPolicyCursor]=useState(''),[policyError,setPolicyError]=useState(''),[policyBusy,setPolicyBusy]=useState(false);
 const pending=useRef<{fingerprint:string;key:string}|null>(null);
 async function loadPolicies(next=''){
  if(policyBusy)return;setPolicyBusy(true);setPolicyError('');
  try{
   const q=new URLSearchParams({limit:'100'});if(next)q.set('cursor',next);
   const response=await fetch('/product-api/policies?'+q,{credentials:'same-origin',redirect:'error',cache:'no-store'});
   if(!response.ok)throw Error('Không tải được chính sách ('+response.status+').');
   const page=await response.json() as {items:{id:string;name:string;state:string}[];next_cursor?:string};
   const drafts=page.items.filter(p=>p.state==='DRAFT');
   setPolicies(old=>next?[...old,...drafts]:drafts);setPolicyCursor(page.next_cursor??'');
  }catch(e){setPolicyError((e as Error).message)}finally{setPolicyBusy(false)}
 }
 async function saveStructure(){
  if(active.current||!policy||!name.trim())return;
  const keys=columns.map(c=>c.key);
  if(keys.some(k=>!validKey(k))||new Set(keys).size!==keys.length||columns.some(c=>!c.label.trim())){setError('Mã cột không hợp lệ.');return}
  const body={policy_id:policy,name:name.trim(),fields:[{path:'lines',label:name.trim(),type:'table',required:true,table:{min_rows:1,max_rows:100,calculations:calculations.map(f=>({target:f.target,expression:{op:f.op,left:f.left,right:f.right}})),totals:calculations.filter(f=>f.total).map(f=>f.target),row_schema:{version:1,fields:columns.map(col=>({key:col.key,label:col.label,type:col.type,required:col.required,required_when_visible:false}))}}}]};
  const fingerprint=JSON.stringify(body);
  if(pending.current?.fingerprint!==fingerprint)pending.current={fingerprint,key:uid()};
  const key=pending.current.key,c=new AbortController();active.current=c;setBusy(true);setError('');setSaved('');
  try{
   const response=await fetch('/product-api/forms',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json','Idempotency-Key':key},body:fingerprint,signal:c.signal});
   if(!response.ok)throw Error('Không lưu được bản nháp ('+response.status+').');
   const receipt=await response.json() as {id:string;name:string;version:number;state:string};
   if(receipt.state!=='DRAFT'||!receipt.id)throw Error('Biên nhận không hợp lệ.');
   pending.current=null;
   if(!c.signal.aborted)setSaved('Đã lưu bản nháp '+receipt.name+' · v'+receipt.version+' · '+receipt.id);
  }catch(e){if(!c.signal.aborted)setError((e as Error).message+' Thử lại cùng cấu hình để không tạo trùng.')}
  finally{if(active.current===c){active.current=null;if(!c.signal.aborted)setBusy(false)}}
 }
 useEffect(()=>()=>active.current?.abort(),[]);
 function invalidate(){setPreview(undefined);setError('')}
 function updateColumn(id:string,patch:Partial<Column>){
  invalidate();
  setColumns(prev=>prev.map(c=>c.id===id?{...c,...patch}:c));
 }
 function removeColumn(id:string){invalidate();setColumns(prev=>prev.filter(c=>c.id!==id));setRows(prev=>prev.map(r=>{const values={...r.values};delete values[id];return {...r,values}}))}
 function updateCalculation(id:string,patch:Partial<Calculation>){invalidate();setCalculations(prev=>prev.map(c=>c.id===id?{...c,...patch}:c))}
 function setCell(id:string,key:string,value:string){invalidate();setRows(prev=>prev.map(r=>r.id===id?{...r,values:{...r.values,[key]:value}}:r))}
 async function calculate(){
  if(active.current)return;
  invalidate();
  const keys=columns.map(c=>c.key);
  if(!keys.length||keys.some(k=>!validKey(k))||new Set(keys).size!==keys.length||columns.some(c=>!c.label.trim())){setError('Mã cột phải hợp lệ, không trùng và có tên.');return}
  const c=new AbortController();active.current=c;setBusy(true);
  const payload={schema:{version:1,fields:columns.map(col=>({key:col.key,label:col.label,type:col.type,required:col.required,required_when_visible:false}))},
   rows:rows.map(row=>({id:row.id,values:Object.fromEntries(columns.filter(col=>row.values[col.id]!==undefined&&row.values[col.id]!=='').map(col=>[col.key,row.values[col.id]]))})),
   min_rows:1,max_rows:100,calculations:calculations.map(f=>({target:f.target,expression:{op:f.op,left:f.left,right:f.right}})),totals:calculations.filter(f=>f.total).map(f=>f.target)};
  try{
   const r=await fetch('/product-api/forms/table-preview',{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:c.signal});
   if(!r.ok)throw Error(r.status===403?'Cần quyền quản trị chính sách.':r.status===401?'Phiên đăng nhập hết hạn.':'Không tính được bảng; kiểm tra schema, dữ liệu và công thức ('+r.status+').');
   const result=await r.json() as Preview;
   if(!result.preview_only||!Array.isArray(result.rows)||!result.totals)throw Error('Phản hồi không hợp lệ.');
   if(!c.signal.aborted)setPreview(result);
  }catch(e){if(!c.signal.aborted)setError((e as Error).message)}
  finally{if(active.current===c){active.current=null;if(!c.signal.aborted)setBusy(false)}}
 }
 return <section className="nv-card nv-panel space-y-2">
  <p>Dữ liệu tính thử chỉ dùng giả lập. Có thể lưu cấu trúc và công thức thành biểu mẫu DRAFT theo chính sách; dữ liệu mẫu không được lưu.</p>
  <fieldset disabled={busy} className="space-y-2">
   <div className="nv-row"><strong>Cột nhập liệu</strong><Button disabled={columns.length>=32} onClick={()=>{invalidate();setColumns(prev=>[...prev,{id:uid(),key:'',label:'',type:'text',required:false}])}}>＋ Cột</Button></div>
   <div className="nv-table"><table><thead><tr><th>Mã</th><th>Tên cột</th><th>Kiểu</th><th>Bắt buộc</th><th/></tr></thead><tbody>{columns.map(col=><tr key={col.id}><td><input aria-label="Mã cột" value={col.key} maxLength={64} onChange={e=>updateColumn(col.id,{key:e.target.value})}/></td><td><input aria-label="Tên cột" value={col.label} maxLength={100} onChange={e=>updateColumn(col.id,{label:e.target.value})}/></td><td><select aria-label="Kiểu cột" value={col.type} onChange={e=>updateColumn(col.id,{type:e.target.value==='decimal'?'decimal':'text'})}><option value="text">Văn bản</option><option value="decimal">Decimal</option></select></td><td><input aria-label="Bắt buộc" type="checkbox" checked={col.required} onChange={e=>updateColumn(col.id,{required:e.target.checked})}/></td><td><Button disabled={columns.length===1} onClick={()=>removeColumn(col.id)}>Xóa</Button></td></tr>)}</tbody></table></div>
   <div className="nv-row"><strong>Công thức từng dòng</strong><Button disabled={calculations.length>=32} onClick={()=>{invalidate();setCalculations(prev=>[...prev,{id:uid(),target:'',op:'multiply',left:'',right:'',total:false}])}}>＋ Công thức</Button></div>
   <div className="nv-table"><table><thead><tr><th>Đích</th><th>Toán hạng 1</th><th>Phép tính</th><th>Toán hạng 2</th><th>Tổng cột</th><th/></tr></thead><tbody>{calculations.map((f,i)=>{
    const options=[...new Set([...columns.filter(c=>c.type==='decimal').map(c=>c.key),...calculations.slice(0,i).map(c=>c.target)].filter(validKey))];
    return <tr key={f.id}><td><input aria-label="Cột tính" maxLength={64} value={f.target} onChange={e=>updateCalculation(f.id,{target:e.target.value})}/></td><td><select aria-label="Toán hạng 1" value={f.left} onChange={e=>updateCalculation(f.id,{left:e.target.value})}><option value="">Chọn</option>{options.map(k=><option key={k}>{k}</option>)}</select></td><td><select aria-label="Phép tính" value={f.op} onChange={e=>updateCalculation(f.id,{op:e.target.value as Calculation['op']})}><option value="add">+</option><option value="subtract">−</option><option value="multiply">×</option></select></td><td><select aria-label="Toán hạng 2" value={f.right} onChange={e=>updateCalculation(f.id,{right:e.target.value})}><option value="">Chọn</option>{options.map(k=><option key={k}>{k}</option>)}</select></td><td><input aria-label="Tính tổng" type="checkbox" checked={f.total} onChange={e=>updateCalculation(f.id,{total:e.target.checked})}/></td><td><Button onClick={()=>{invalidate();setCalculations(prev=>prev.filter(c=>c.id!==f.id))}}>Xóa</Button></td></tr>
   })}</tbody></table></div>
   <div className="nv-row"><strong>Dữ liệu xem thử</strong><Button disabled={rows.length>=100} onClick={()=>{invalidate();setRows(prev=>[...prev,{id:uid(),values:{}}])}}>＋ Dòng</Button></div>
   <div className="nv-table"><table><thead><tr><th>STT</th>{columns.map(c=><th key={c.id}>{c.label||c.key||'Chưa đặt tên'}</th>)}{calculations.map(f=><th key={f.id}>{f.target||'Cột tính'}</th>)}<th/></tr></thead><tbody>{rows.map((row,i)=><tr key={row.id}><td>{i+1}</td>{columns.map(c=><td key={c.id}><input aria-label={'Dòng '+(i+1)+' '+c.label} inputMode={c.type==='decimal'?'decimal':'text'} maxLength={256} value={row.values[c.id]??''} onChange={e=>setCell(row.id,c.id,e.target.value)}/></td>)}{calculations.map(f=><td key={f.id}>{preview?.rows.find(r=>r.id===row.id)?.calculated[f.target]??'—'}</td>)}<td><Button disabled={rows.length===1} onClick={()=>{invalidate();setRows(prev=>prev.filter(r=>r.id!==row.id))}}>Xóa</Button></td></tr>)}</tbody></table></div>
   <Button variant="primary" onClick={()=>void calculate()}>Tính thử trên server</Button>
   <div className="nv-row flex-wrap"><label>Tên bảng kê<input value={name} maxLength={100} onChange={e=>setName(e.target.value)}/></label>
    <label>Chính sách nháp<select value={policy} onChange={e=>setPolicy(e.target.value)}><option value="">Chọn chính sách</option>{policies.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select></label>
    <Button disabled={policyBusy} onClick={()=>{setPolicy('');void loadPolicies()}}>Tải chính sách</Button>{policyCursor&&<Button disabled={policyBusy} onClick={()=>void loadPolicies(policyCursor)}>Tải thêm</Button>}
    <Button variant="primary" disabled={!policy||!name.trim()||policyBusy} onClick={()=>void saveStructure()}>Lưu bảng và công thức (nháp)</Button></div>
  </fieldset>
  {policyError&&<p role="alert">{policyError}</p>}{saved&&<p role="status">{saved}</p>}
  {busy&&<p role="status">Đang tính…</p>}{error&&<p role="alert" className="nv-org-error">{error}</p>}
  {preview&&<div className="nv-table"><table><tbody>{Object.entries(preview.totals).map(([k,v])=><tr key={k}><th>Tổng {k}</th><td>{v}</td></tr>)}</tbody></table></div>}
 </section>
}
