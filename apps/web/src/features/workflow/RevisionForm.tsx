import {Button,Select,Input,TableFrame} from '../../ui-kit';
import { useEffect, useRef, useState } from 'react';
import {createPortal} from 'react-dom';
import {useUnsavedChanges} from '../../product/useUnsavedChanges';
import {ApiError} from '../../product/sessionApi';
import {officialValues,type ConfirmedIntake} from '../../product/document-intake';

type Field = {key:string;label?:string;type:'text'|'decimal'|'money'|'date'|'boolean'|'enum'|'table';table?:{row_schema:{fields:Field[]};min_rows:number;max_rows:number;calculations?:{target:string}[];totals?:string[]};required:boolean;required_when_visible:boolean;visible_if?:{field:string;equals:unknown}|null;options?:string[]|null;source_path?:string;layout?:{row:number;column:number;width:number}};
type Pin = {revision_id:string;policy_id:string;form_version_id:string;schema_hash:string;schema:{version:number;fields:Field[]};origin:string;bound_on:string;policy_current:boolean};
type ComputedTable={preview_only:boolean;rows:{id:string;calculated:Record<string,string>}[];totals:Record<string,string>};
type Report = {computed_tables?:Record<string,ComputedTable>|null;revision_id:string;schema_hash:string;preview_only:boolean;validation:{valid:boolean;fields:{key:string;issue:string|null}[]}};
type Values=Record<string,unknown>;
type SaveBody={revision_id:string;schema_hash:string;values:Values};
type SaveAttempt={key:string;version:number;body:SaveBody};
type Saved={id:string;revision_id:string;dossier_version:number;schema_hash:string;values_hash:string;values_json:Values};
type FormRequest={controller:AbortController;kind:'read'|'mutation'};

function visibleFields(fields:Field[],values:Values):Set<string>{
 const visible=new Set<string>();
 for(const field of fields){
   const condition=field.visible_if;
   if(!condition||(visible.has(condition.field)&&values[condition.field]===condition.equals))visible.add(field.key);
 }
 return visible;
}

export type RevisionFormState={ready:boolean;busy:boolean};
type Access = {token:string;session?:never} | {session:true;token?:never};
export function RevisionForm({dossierId,token,session,version,onSaved,onState,compact=false,externalDisabled=false,readOnly=false,saveTarget,intakeSource}:{dossierId:string;version:number;onSaved?:()=>void;onState?:(state:RevisionFormState)=>void;compact?:boolean;externalDisabled?:boolean;readOnly?:boolean;saveTarget?:HTMLElement|null;intakeSource?:ConfirmedIntake}&Access){
 const [pin,setPin]=useState<Pin|null>(null);
 const [values,setValues]=useState<Values>({});
 const [report,setReport]=useState<Report|null>(null);
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState('');
 const request=useRef<FormRequest|null>(null);
 const pending=useRef<SaveAttempt|null>(null);
 const [loadedVersion,setLoadedVersion]=useState(version);
 const reloadAttempt=useRef<number|undefined>(undefined),intakeSeed=useRef(false);
 const versionChanged=version>loadedVersion;
 const [saved,setSaved]=useState<Saved|null>(null);
 const [uncertain,setUncertain]=useState(false),[dirty,setDirty]=useState(false);
 useUnsavedChanges(dirty||uncertain);
 useEffect(()=>{onState?.({ready:!!pin?.policy_current&&!!saved&&!dirty&&!uncertain&&!busy&&!versionChanged,busy:busy||uncertain});},[pin,saved,dirty,uncertain,busy,versionChanged,onState]);
 const path=(session?'/v1/dossiers/':'/__diagnostics/dossiers/')+encodeURIComponent(dossierId)+'/revision-form';
 const authHeaders:Record<string,string>=session?{}:token?{Authorization:'Bearer '+token}:{};
 const credentials:RequestCredentials=session?'same-origin':'omit';
 // Fast Refresh replays effects with busy state preserved; leave validation/save requests running.
 useEffect(()=>{if(session)load();return()=>{const current=request.current;if(current?.kind==='read')current.controller.abort()}},[]);
 async function run<T>(url:string,receive:(data:T,signal:AbortSignal)=>void|Promise<void>,body?:unknown,extra:Record<string,string>={}){
  const current=request.current;
  const resumeRead=body===undefined&&current?.kind==='read'&&current.controller.signal.aborted;
  if((current&&!resumeRead)||(busy&&!resumeRead)||(!session&&!token))return;
  const c=new AbortController(),operation:FormRequest={controller:c,kind:body===undefined?'read':'mutation'};
  request.current=operation;setBusy(true);setMessage('');
  try{
   const res=await fetch(url,{method:body?'POST':'GET',headers:{...authHeaders,...(body?{'Content-Type':'application/json'}:{}),...extra},
    body:body?JSON.stringify(body):undefined,credentials,cache:'no-store',redirect:'error',signal:c.signal});
   if(c.signal.aborted||request.current!==operation)return;
   if(!res.ok){if(extra['Idempotency-Key']&&res.status<500&&res.status!==429){pending.current=null;setUncertain(false);setReport(null)}throw new Error(res.status===409?'Hồ sơ hoặc quy định đã thay đổi. Thông tin bạn nhập vẫn được giữ; tải lại sau khi kiểm tra thay đổi.':new ApiError(res.status).message);}
   const data=await res.json() as T;if(!c.signal.aborted&&request.current===operation)await receive(data,c.signal);
  }catch(e){if(!c.signal.aborted&&request.current===operation)setMessage(e instanceof Error?e.message:'Không tải được biểu mẫu.');}
  // Keep an aborted read identifiable until effect replay replaces it; stale completions never unlock a newer request.
  finally{if(request.current===operation&&!c.signal.aborted){request.current=null;setBusy(false);}}
 }
 function load(manual=false){
  const resumeRead=request.current?.kind==='read'&&request.current.controller.signal.aborted;
  if((busy&&!resumeRead)||uncertain||(dirty&&!resumeRead&&(!manual||!window.confirm('Tải lại sẽ thay các thông tin chưa lưu bằng bản đã lưu. Bạn có muốn tải lại?'))))return;
  void run<Pin|null>(path,async (data,signal)=>{
   let seeded=0;
   if(data&&!Array.isArray(data.schema.fields))throw new Error('Schema không hợp lệ.');
   if(data){
    const response=await fetch(path+'/values/'+encodeURIComponent(data.revision_id),{headers:authHeaders,credentials,cache:'no-store',redirect:'error',signal});
    if(!response.ok)throw new Error('Không tải được giá trị đã lưu.');
    const prior=await response.json() as Saved|null;
    if(signal.aborted)return;
    if(prior&&(prior.revision_id!==data.revision_id||prior.schema_hash!==data.schema_hash||prior.dossier_version>version))throw new Error('Hồ sơ đã thay đổi. Tải lại chi tiết để cập nhật.');
    setSaved(prior);
    if(!prior&&!readOnly&&data.policy_current&&intakeSource&&!intakeSeed.current){intakeSeed.current=true;const mapped=officialValues(data.schema.fields,intakeSource.candidates,{});seeded=mapped.applied;setValues(mapped.values)}else setValues(prior?.values_json??{});
   }
   setPin(data);setReport(null);setDirty(seeded>0);setLoadedVersion(version);setMessage(seeded?'Đã điền '+seeded+' trường khớp biểu mẫu từ tài liệu; kiểm tra và lưu.':!data?'Hồ sơ chưa có biểu mẫu chính thức được áp dụng.':data.policy_current?'':'Quy định áp dụng đã thay đổi. Cần cập nhật phiên bản hồ sơ trước khi tiếp tục.');
  });
 }
 function change(key:string,value:unknown){
  if(!pin||externalDisabled||busy||uncertain||readOnly)return;
  setDirty(true);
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
  if(readOnly||externalDisabled||!pin||!pin.policy_current||busy||uncertain||versionChanged)return;
  setReport(null);
  void run<Report>(path+'/validate',data=>{
   if(data.revision_id!==pin.revision_id||data.schema_hash!==pin.schema_hash||data.preview_only!==true)
    throw new Error('Biên nhận không đúng phiên bản.');
   setReport(data);setMessage(data.validation.valid?'Thông tin đã được kiểm tra; chưa lưu hồ sơ.':'Kiểm tra lại các thông tin được đánh dấu bên dưới.');
  },{revision_id:pin.revision_id,schema_hash:pin.schema_hash,values});
 }
 function acceptSaved(data:Saved,p:SaveAttempt){
  if(data.revision_id!==p.body.revision_id||data.schema_hash!==p.body.schema_hash||data.dossier_version!==p.version+1)throw new Error('Chưa xác nhận được kết quả lưu đúng phiên bản. Hãy thử lại cùng yêu cầu.');
  pending.current=null;setUncertain(false);setSaved(data);setLoadedVersion(data.dossier_version);setDirty(false);setReport(null);setMessage('Đã lưu thông tin.');onSaved?.();
 }
 function attempt():SaveAttempt{
  if(pending.current)return pending.current;
  if(!pin)throw new Error('Chưa tải được biểu mẫu.');
  return pending.current={key:crypto.randomUUID(),version,body:{revision_id:pin.revision_id,schema_hash:pin.schema_hash,values:structuredClone(values)}};
 }
 function save(){
  if(readOnly||externalDisabled||busy||!pin?.policy_current||(!uncertain&&(versionChanged||!report?.validation.valid)))return;
  const p=attempt();setUncertain(true);
  void run<Saved>(path+'/values',data=>acceptSaved(data,p),p.body,{'Idempotency-Key':p.key,'If-Finance-Version':'"v1:dossier:'+dossierId+':'+p.version+'"'});
 }
 function saveAndContinue(){
  if(readOnly||externalDisabled||busy||!pin?.policy_current)return;
  if(uncertain){save();return;}
  if(versionChanged)return;
  const body:SaveBody={revision_id:pin.revision_id,schema_hash:pin.schema_hash,values:structuredClone(values)};
  void run<Report>(path+'/validate',async (checked,signal)=>{
   if(checked.revision_id!==pin.revision_id||checked.schema_hash!==pin.schema_hash||checked.preview_only!==true)throw new Error('Kết quả kiểm tra không thuộc phiên bản hồ sơ đang mở.');
   setReport(checked);
   if(!checked.validation.valid){setMessage('Chưa lưu: hãy sửa các thông tin được đánh dấu.');return;}
   const p:SaveAttempt={key:crypto.randomUUID(),version,body};pending.current=p;setUncertain(true);
   const response=await fetch(path+'/values',{method:'POST',headers:{...authHeaders,'Content-Type':'application/json','Idempotency-Key':p.key,'If-Finance-Version':'"v1:dossier:'+dossierId+':'+p.version+'"'},body:JSON.stringify(p.body),credentials,cache:'no-store',redirect:'error',signal});
   if(!response.ok){
    if(response.status<500&&response.status!==429){pending.current=null;setUncertain(false);setReport(null);}
    throw new Error(response.status===409?'Hồ sơ vừa được cập nhật ở nơi khác. Thông tin bạn nhập vẫn được giữ; cập nhật hồ sơ trước khi lưu.':new ApiError(response.status).message);
   }
   acceptSaved(await response.json() as Saved,p);
  },body);
 }
 useEffect(()=>{
  if(session&&pin&&versionChanged&&!dirty&&!uncertain&&!busy&&reloadAttempt.current!==version){reloadAttempt.current=version;load();}
 },[session,pin,version,versionChanged,dirty,uncertain,busy]);
 const compactSave=pin&&(!saved||dirty||uncertain)?<Button type="button" variant="primary" busy={busy} disabled={readOnly||busy||externalDisabled||!pin.policy_current||versionChanged&&!uncertain} onClick={saveAndContinue}>{uncertain?'Thử lại lưu thông tin':onSaved?'Lưu và tiếp tục':'Lưu thông tin'}</Button>:null;
 const visible=pin?visibleFields(pin.schema.fields,values):new Set<string>();
 const content=<div className="space-y-2">
  {(!compact||!pin||versionChanged)&&<Button type="button" disabled={busy||uncertain||externalDisabled} onClick={()=>load(true)}>Tải biểu mẫu</Button>}
  {versionChanged&&<p role="alert">Hồ sơ vừa được cập nhật. Thông tin đang nhập vẫn được giữ; tải lại biểu mẫu để đối chiếu trước khi lưu.</p>}
  {pin&&<>
   {!compact&&<><p>Schema v{pin.schema.version} · {pin.origin} · {pin.bound_on}</p><p><code>{pin.schema_hash}</code></p></>}
   {compact&&intakeSource&&<details className="nv-intake-official-source"><summary>Nguồn đề xuất · {intakeSource.file.name}</summary><div className="nv-intake-source-list">{intakeSource.candidates.map(c=><div key={c.key}><strong>{c.label}: {c.value}</strong><small>{c.location} · {c.raw}</small></div>)}<small>Chỉ trường tương thích được điền; không thay giá trị đã lưu.</small></div></details>}
   <p className="text-xs">Thông tin có nhãn “Bắt buộc” cần hoàn thiện để tiếp tục. Chứng từ được bổ sung ở bước tiếp theo.</p>
   <fieldset disabled={readOnly||busy||uncertain||externalDisabled||!pin.policy_current} className="grid grid-cols-1 gap-2 md:grid-cols-2">
    {pin.schema.fields.filter(f=>visible.has(f.key)).map(f=>{
     const value=values[f.key];const issue=report?.validation.fields.find(x=>x.key===f.key)?.issue;
     const label=(f.label??f.key)+((f.required||f.required_when_visible)?' · Bắt buộc':' · Tùy chọn');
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
   {!compact&&<Button type="button" disabled={readOnly||busy||uncertain||externalDisabled||!pin.policy_current} onClick={validate}>Kiểm tra thông tin</Button>}
   {saved&&<p>{dirty?'Đã thay đổi — cần kiểm tra và lưu lại.':'Đã lưu thông tin.'}{!compact&&<> Biên nhận v{saved.dossier_version} · <code>{saved.values_hash}</code></>}</p>}
   {compact?(saveTarget?createPortal(compactSave,saveTarget):compactSave):<Button type="button" disabled={readOnly||busy||externalDisabled||!pin.policy_current||(!report?.validation.valid&&!uncertain)||saved?.dossier_version===version+1} onClick={save}>{uncertain?'Thử lại đúng lệnh lưu':'Lưu dữ liệu khai báo'}</Button>}
   {uncertain&&<p role="alert">Chưa xác nhận được kết quả lưu. Bấm thử lại; hệ thống giữ nguyên yêu cầu để tránh lưu trùng.</p>}
  </>}
  <p role="status">{message}</p>
  </div>;
 return compact?content:<details open={session||undefined} className="space-y-2"><summary>Biểu mẫu cố định theo revision</summary>{content}</details>;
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
