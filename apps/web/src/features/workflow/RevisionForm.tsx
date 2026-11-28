import { useEffect, useRef, useState } from 'react';

type Field = {key:string;label?:string;type:'text'|'decimal'|'money'|'date'|'boolean'|'enum';required:boolean;required_when_visible:boolean;visible_if?:{field:string;equals:unknown}|null;options?:string[]|null;source_path?:string;layout?:{row:number;column:number;width:number}};
type Pin = {revision_id:string;policy_id:string;form_version_id:string;schema_hash:string;schema:{version:number;fields:Field[]};origin:string;bound_on:string;policy_current:boolean};
type Report = {revision_id:string;schema_hash:string;preview_only:boolean;validation:{valid:boolean;fields:{key:string;issue:string|null}[]}};
type Values=Record<string,unknown>;

function visibleFields(fields:Field[],values:Values):Set<string>{
 const visible=new Set<string>();
 for(const field of fields){
   const condition=field.visible_if;
   if(!condition||(visible.has(condition.field)&&values[condition.field]===condition.equals))visible.add(field.key);
 }
 return visible;
}

export function RevisionForm({dossierId,token}:{dossierId:string;token:string}){
 const [pin,setPin]=useState<Pin|null>(null);
 const [values,setValues]=useState<Values>({});
 const [report,setReport]=useState<Report|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const request=useRef<AbortController|null>(null);
 const path='/__diagnostics/dossiers/'+encodeURIComponent(dossierId)+'/revision-form';
 useEffect(()=>()=>request.current?.abort(),[]);
 async function run<T>(url:string,receive:(data:T)=>void,body?:unknown){
  if(busy||!token)return;
  const c=new AbortController();request.current?.abort();request.current=c;setBusy(true);setMessage('');
  try{
   const res=await fetch(url,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined,credentials:'omit',cache:'no-store',redirect:'error',signal:c.signal});
   if(!res.ok)throw new Error(res.status===409?'Phiên bản hoặc chính sách đã thay đổi. Tải lại.':'HTTP '+res.status);
   const data=await res.json() as T;if(!c.signal.aborted)receive(data);
  }catch(e){if(!c.signal.aborted)setMessage(e instanceof Error?e.message:'Không tải được biểu mẫu.');}
  finally{if(!c.signal.aborted)setBusy(false);}
 }
 function load(){
  setPin(null);setValues({});setReport(null);
  void run<Pin|null>(path,data=>{
   if(data&&!Array.isArray(data.schema.fields))throw new Error('Schema không hợp lệ.');
   setPin(data);setMessage(!data?'Revision chưa có bản khóa biểu mẫu. Không tự chọn schema mới.':data.policy_current?'Đã tải schema cố định của revision.':'Chính sách không còn hiệu lực. Cần tạo revision mới theo quy trình.');
  });
 }
 function change(key:string,value:unknown){
  if(!pin)return;
  setValues(old=>{
   const next={...old};
   if(value===undefined)delete next[key];else next[key]=value;
   const allowed=visibleFields(pin.schema.fields,next);
   for(const k of Object.keys(next))if(!allowed.has(k))delete next[k];
   return next;
  });
  setReport(null);
 }
 function validate(){
  if(!pin||!pin.policy_current)return;
  setReport(null);
  void run<Report>(path+'/validate',data=>{
   if(data.revision_id!==pin.revision_id||data.schema_hash!==pin.schema_hash||data.preview_only!==true)
    throw new Error('Biên nhận không đúng phiên bản.');
   setReport(data);setMessage(data.validation.valid?'Giá trị mẫu đúng schema; chưa lưu hồ sơ.':'Giá trị mẫu còn lỗi.');
  },{revision_id:pin.revision_id,schema_hash:pin.schema_hash,values});
 }
 const visible=pin?visibleFields(pin.schema.fields,values):new Set<string>();
 return <details className="space-y-2">
  <summary>Biểu mẫu cố định theo revision</summary>
  <button type="button" disabled={busy} onClick={load}>Tải biểu mẫu</button>
  {pin&&<>
   <p>Schema v{pin.schema.version} · {pin.origin} · {pin.bound_on}</p>
   <p><code>{pin.schema_hash}</code></p>
   <p>Kiểm tra mẫu tại server, không thay đổi hồ sơ hay xác minh chứng từ.</p>
   <fieldset disabled={busy||!pin.policy_current} className="grid grid-cols-1 gap-2 md:grid-cols-2">
    {pin.schema.fields.filter(f=>visible.has(f.key)).map(f=>{
     const value=values[f.key];const issue=report?.validation.fields.find(x=>x.key===f.key)?.issue;
     const label=(f.label??f.key)+((f.required||f.required_when_visible)?' *':'');
     const money=value&&typeof value==='object'?value as {amount?:string;currency?:string}:{};
     return <div key={f.key} className="space-y-1">
      <label>{label}
       {f.type==='boolean'?<select value={value===true?'true':value===false?'false':''} onChange={e=>change(f.key,e.target.value===''?undefined:e.target.value==='true')}><option value="">Chọn</option><option value="true">Có</option><option value="false">Không</option></select>:
        f.type==='enum'?<select value={typeof value==='string'?value:''} onChange={e=>change(f.key,e.target.value||undefined)}><option value="">Chọn</option>{(f.options??[]).map(o=><option key={o} value={o}>{o}</option>)}</select>:
        f.type==='money'?<span className="flex gap-1"><input aria-label={label+' số tiền'} inputMode="decimal" value={money.amount??''} onChange={e=>change(f.key,{amount:e.target.value,currency:money.currency??'VND'})}/><input aria-label={label+' tiền tệ'} maxLength={3} value={money.currency??'VND'} onChange={e=>change(f.key,{amount:money.amount??'',currency:e.target.value.toUpperCase()})}/></span>:
        <input type={f.type==='date'?'date':'text'} inputMode={f.type==='decimal'?'decimal':'text'} maxLength={4096} value={typeof value==='string'?value:''} onChange={e=>change(f.key,e.target.value||undefined)}/>}
      </label>
      {issue&&<p role="alert">{issue}</p>}
     </div>;
    })}
   </fieldset>
   <button type="button" disabled={busy||!pin.policy_current} onClick={validate}>Kiểm tra giá trị theo schema gốc</button>
  </>}
  <p role="status">{message}</p>
 </details>;
}
