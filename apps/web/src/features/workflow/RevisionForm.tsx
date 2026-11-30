import {Button,Select,Input,TableFrame} from '../../ui-kit';
import { useEffect, useRef, useState } from 'react';

type Field = {key:string;label?:string;type:'text'|'decimal'|'money'|'date'|'boolean'|'enum'|'table';table?:{row_schema:{fields:Field[]};min_rows:number;max_rows:number;calculations?:{target:string}[];totals?:string[]};required:boolean;required_when_visible:boolean;visible_if?:{field:string;equals:unknown}|null;options?:string[]|null;source_path?:string;layout?:{row:number;column:number;width:number}};
type Pin = {revision_id:string;policy_id:string;form_version_id:string;schema_hash:string;schema:{version:number;fields:Field[]};origin:string;bound_on:string;policy_current:boolean};
type ComputedTable={preview_only:boolean;rows:{id:string;calculated:Record<string,string>}[];totals:Record<string,string>};
type Report = {computed_tables?:Record<string,ComputedTable>|null;revision_id:string;schema_hash:string;preview_only:boolean;validation:{valid:boolean;fields:{key:string;issue:string|null}[]}};
type Values=Record<string,unknown>;
type Saved={id:string;revision_id:string;dossier_version:number;schema_hash:string;values_hash:string;values_json:Values};

function visibleFields(fields:Field[],values:Values):Set<string>{
 const visible=new Set<string>();
 for(const field of fields){
   const condition=field.visible_if;
   if(!condition||(visible.has(condition.field)&&values[condition.field]===condition.equals))visible.add(field.key);
 }
 return visible;
}

type Access = {token:string;session?:never} | {session:true;token?:never};
export function RevisionForm({dossierId,token,session,version,onSaved,readOnly=false}:{dossierId:string;version:number;onSaved?:()=>void;readOnly?:boolean}&Access){
 const [pin,setPin]=useState<Pin|null>(null);
 const [values,setValues]=useState<Values>({});
 const [report,setReport]=useState<Report|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const request=useRef<AbortController|null>(null);
 const pending=useRef<{fingerprint:string;key:string}|null>(null);
 const [saved,setSaved]=useState<Saved|null>(null);
 const [uncertain,setUncertain]=useState(false);
 const path=(session?'/v1/dossiers/':'/__diagnostics/dossiers/')+encodeURIComponent(dossierId)+'/revision-form';
 const authHeaders:Record<string,string>=session?{}:token?{Authorization:'Bearer '+token}:{};
 const credentials:RequestCredentials=session?'same-origin':'omit';
 useEffect(()=>{if(session)load();return()=>request.current?.abort()},[]);
 async function run<T>(url:string,receive:(data:T)=>void|Promise<void>,body?:unknown,extra:Record<string,string>={}){
  if(busy||(!session&&!token))return;
  const c=new AbortController();request.current?.abort();request.current=c;setBusy(true);setMessage('');
  try{
   const res=await fetch(url,{method:body?'POST':'GET',headers:{...authHeaders,...(body?{'Content-Type':'application/json'}:{}),...extra},
    body:body?JSON.stringify(body):undefined,credentials,cache:'no-store',redirect:'error',signal:c.signal});
   if(!res.ok){if(extra['Idempotency-Key']&&res.status<500&&res.status!==429){pending.current=null;setUncertain(false);setReport(null)}throw new Error(res.status===409?'Phiên bản hoặc chính sách đã thay đổi. Tải lại.':'HTTP '+res.status);}
   const data=await res.json() as T;if(!c.signal.aborted)await receive(data);
  }catch(e){if(!c.signal.aborted)setMessage(e instanceof Error?e.message:'Không tải được biểu mẫu.');}
  finally{if(!c.signal.aborted)setBusy(false);}
 }
 function load(){
  setPin(null);setValues({});setReport(null);setSaved(null);
  void run<Pin|null>(path,async data=>{
   if(data&&!Array.isArray(data.schema.fields))throw new Error('Schema không hợp lệ.');
   if(data){
    const response=await fetch(path+'/values/'+encodeURIComponent(data.revision_id),{headers:authHeaders,credentials,cache:'no-store',redirect:'error',signal:request.current?.signal});
    if(!response.ok)throw new Error('Không tải được giá trị đã lưu.');
    const prior=await response.json() as Saved|null;
    if(request.current?.signal.aborted)return;
    if(prior){if(prior.revision_id!==data.revision_id||prior.schema_hash!==data.schema_hash||prior.dossier_version>version)throw new Error('Hồ sơ đã đổi. Tải lại chi tiết.');setSaved(prior);setValues(prior.values_json);}
   }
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
  if(readOnly||!pin||!pin.policy_current)return;
  setReport(null);
  void run<Report>(path+'/validate',data=>{
   if(data.revision_id!==pin.revision_id||data.schema_hash!==pin.schema_hash||data.preview_only!==true)
    throw new Error('Biên nhận không đúng phiên bản.');
   setReport(data);setMessage(data.validation.valid?'Giá trị mẫu đúng schema; chưa lưu hồ sơ.':'Giá trị mẫu còn lỗi.');
  },{revision_id:pin.revision_id,schema_hash:pin.schema_hash,values});
 }
 function save(){
  if(readOnly||!pin||!pin.policy_current||(!report?.validation.valid&&!uncertain))return;
  const body={revision_id:pin.revision_id,schema_hash:pin.schema_hash,values};
  const fingerprint=JSON.stringify([version,body]);
  if(pending.current?.fingerprint!==fingerprint)pending.current={fingerprint,key:crypto.randomUUID()};
  setUncertain(true);
  void run<Saved>(path+'/values',data=>{
   if(data.revision_id!==pin.revision_id||data.schema_hash!==pin.schema_hash||data.dossier_version!==version+1)throw new Error('Biên nhận lưu không hợp lệ.');
   pending.current=null;setUncertain(false);setSaved(data);setReport(null);setMessage('Đã lưu dữ liệu khai báo. Tải lại hồ sơ để nhận phiên bản mới.');onSaved?.();
  },body,{'Idempotency-Key':pending.current.key,'If-Finance-Version':'"v1:dossier:'+dossierId+':'+version+'"'});
 }
 const visible=pin?visibleFields(pin.schema.fields,values):new Set<string>();
 return <details open={session||undefined} className="space-y-2">
  <summary>Biểu mẫu cố định theo revision</summary>
  <Button type="button" disabled={busy||uncertain} onClick={load}>Tải biểu mẫu</Button>
  {pin&&<>
   <p>Schema v{pin.schema.version} · {pin.origin} · {pin.bound_on}</p>
   <p><code>{pin.schema_hash}</code></p>
   <p>Dữ liệu khai báo chưa phải chứng từ hoặc số liệu tài chính đã xác minh.</p>
   <fieldset disabled={readOnly||busy||uncertain||!pin.policy_current} className="grid grid-cols-1 gap-2 md:grid-cols-2">
    {pin.schema.fields.filter(f=>visible.has(f.key)).map(f=>{
     const value=values[f.key];const issue=report?.validation.fields.find(x=>x.key===f.key)?.issue;
     const label=(f.label??f.key)+((f.required||f.required_when_visible)?' *':'');
     const money=value&&typeof value==='object'?value as {amount?:string;currency?:string}:{};
     if(f.type==='table')return <div key={f.key} className="space-y-1 md:col-span-2"><strong>{label}</strong><RepeatableRows field={f} value={value} computed={report?.computed_tables?.[f.key]} onChange={v=>change(f.key,v)}/>{issue&&<p role="alert">{issue}</p>}</div>;
     return <div key={f.key} className="space-y-1">
      <label>{label}
       {f.type==='boolean'?<Select value={value===true?'true':value===false?'false':''} onChange={e=>change(f.key,e.target.value===''?undefined:e.target.value==='true')}><option value="">Chọn</option><option value="true">Có</option><option value="false">Không</option></Select>:
        f.type==='enum'?<Select value={typeof value==='string'?value:''} onChange={e=>change(f.key,e.target.value||undefined)}><option value="">Chọn</option>{(f.options??[]).map(o=><option key={o} value={o}>{o}</option>)}</Select>:
        f.type==='money'?<span className="flex gap-1"><Input aria-label={label+' số tiền'} inputMode="decimal" value={money.amount??''} onChange={e=>change(f.key,{amount:e.target.value,currency:money.currency??'VND'})}/><Input aria-label={label+' tiền tệ'} maxLength={3} value={money.currency??'VND'} onChange={e=>change(f.key,{amount:money.amount??'',currency:e.target.value.toUpperCase()})}/></span>:
        <Input type={f.type==='date'?'date':'text'} inputMode={f.type==='decimal'?'decimal':'text'} maxLength={4096} value={typeof value==='string'?value:''} onChange={e=>change(f.key,e.target.value||undefined)}/>}
      </label>
      {issue&&<p role="alert">{issue}</p>}
     </div>;
    })}
   </fieldset>
   <Button type="button" disabled={readOnly||busy||uncertain||!pin.policy_current} onClick={validate}>Kiểm tra giá trị theo schema gốc</Button>
   {saved&&<p>Biên nhận lưu v{saved.dossier_version} · <code>{saved.values_hash}</code></p>}
   <Button type="button" disabled={readOnly||busy||!pin.policy_current||(!report?.validation.valid&&!uncertain)||saved?.dossier_version===version+1} onClick={save}>{uncertain?'Thử lại đúng lệnh lưu':'Lưu dữ liệu khai báo'}</Button>
   {uncertain&&<p>Chưa rõ kết quả lưu; thử lại cùng idempotency key hoặc tải lại hồ sơ từ danh sách.</p>}
  </>}
  <p role="status">{message}</p>
 </details>;
}

type TableRow={id:string;values:Values};
function RepeatableRows({field,value,onChange,computed}:{field:Field;value:unknown;computed?:ComputedTable;onChange:(value:TableRow[])=>void}){
 const spec=field.table;
 if(!spec||!Array.isArray(spec.row_schema.fields))return <p role="alert">Cấu hình bảng không hợp lệ.</p>;
 const rows=Array.isArray(value)?value as TableRow[]:[];
 const columns=spec.row_schema.fields;
 const targets=(spec.calculations??[]).map(f=>f.target);
 function setCell(row:TableRow,key:string,v:unknown){
  const values={...row.values};if(v===undefined)delete values[key];else values[key]=v;
  const allowed=visibleFields(columns,values);
  for(const k of Object.keys(values))if(!allowed.has(k))delete values[k];
  onChange(rows.map(r=>r.id===row.id?{...r,values}:r));
 }
 return <TableFrame ><table><thead><tr><th>STT</th>{columns.map(c=><th key={c.key}>{c.label??c.key}{c.required||c.required_when_visible?' *':''}</th>)}{targets.map(k=><th key={k}>{k} (tính)</th>)}<th/></tr></thead><tbody>{rows.map((row,i)=>{
  const visible=visibleFields(columns,row.values);
  return <tr key={row.id}><td>{i+1}</td>{columns.map(c=>{
   const v=row.values[c.key];const label=(c.label??c.key)+' dòng '+(i+1);
   const money=v&&typeof v==='object'?v as {amount?:string;currency?:string}:{};
   return <td key={c.key}>{!visible.has(c.key)?'—':c.type==='boolean'?<Select aria-label={label} value={v===true?'true':v===false?'false':''} onChange={e=>setCell(row,c.key,e.target.value===''?undefined:e.target.value==='true')}><option value="">Chọn</option><option value="true">Có</option><option value="false">Không</option></Select>:c.type==='enum'?<Select aria-label={label} value={typeof v==='string'?v:''} onChange={e=>setCell(row,c.key,e.target.value||undefined)}><option value="">Chọn</option>{(c.options??[]).map(o=><option key={o}>{o}</option>)}</Select>:c.type==='money'?<span className="flex gap-1"><Input aria-label={label+' số tiền'} inputMode="decimal" value={money.amount??''} onChange={e=>setCell(row,c.key,{amount:e.target.value,currency:money.currency??'VND'})}/><Input aria-label={label+' tiền tệ'} maxLength={3} value={money.currency??'VND'} onChange={e=>setCell(row,c.key,{amount:money.amount??'',currency:e.target.value.toUpperCase()})}/></span>:c.type==='table'?<span role="alert">Không hỗ trợ bảng lồng.</span>:<Input aria-label={label} type={c.type==='date'?'date':'text'} inputMode={c.type==='decimal'?'decimal':'text'} value={typeof v==='string'?v:''} maxLength={4096} onChange={e=>setCell(row,c.key,e.target.value||undefined)}/>}</td>
  })}{targets.map(k=><td key={k}>{computed?.rows.find(r=>r.id===row.id)?.calculated[k]??'—'}</td>)}<td><Button type="button" onClick={()=>onChange(rows.filter(r=>r.id!==row.id))}>Xóa</Button></td></tr>
 })}</tbody></table><Button type="button" disabled={rows.length>=spec.max_rows} onClick={()=>onChange([...rows,{id:crypto.randomUUID(),values:{}}])}>＋ Thêm dòng</Button><small> Tối thiểu {spec.min_rows}, tối đa {spec.max_rows} dòng.</small>{computed&&Object.entries(computed.totals).map(([k,v])=><p key={k}>Tổng {k}: {v} (tính từ dữ liệu khai báo)</p>)}</TableFrame>;
}
