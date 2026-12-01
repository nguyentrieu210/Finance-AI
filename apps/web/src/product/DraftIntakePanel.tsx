import {createPortal} from 'react-dom';
import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Input,Panel,Row,Select,TableFrame,Textarea} from '../ui-kit';
import type {components} from '../generated/api';
import {sessionApi,message,ApiError} from './sessionApi';
import {intakeCases,intakeLabel,type IntakeKind} from './draft-intake';
import {fields,makeIntakeWorkbook,readIntakeWorkbook,intakeDocumentKind,intakeMime,intakeFilename,intakeFileVersion,MAX_DRAFT_BYTES,type DraftData} from './draft-intake-document';
import {sha256} from './reference-packages/original-renderer';
import {useUnsavedChanges} from './useUnsavedChanges';
import {candidateValues,type ConfirmedIntake} from './document-intake';
type D=components['schemas']['Dossier'];type Doc=components['schemas']['Document'];type Grant=components['schemas']['UploadGrant'];type Intent=components['schemas']['UploadIntent'];
type PendingCommand={path:string;body?:string;version:string;key:string;step:string};
type Pending={data:DraftData;file:Uint8Array;sha:string;b64:string;version:string;key:string;attempt:number;intent?:Intent;grant?:Grant;uploaded?:boolean;command?:PendingCommand};
const emptyRow=()=>({description:'',quantity:'',unit_price:'',amount:''});
export function DraftIntakePanel({dossier,reference,onReference,onMode,onNext,disabled=false,onBusy,onData,requesterName,saveTarget,wizard=false,onSavedState,intakeSource}:{dossier:D;reference?:string;onReference:(code:string)=>void;onMode:(mode:'loading'|'draft'|'official'|'error')=>void;onNext:(code:string)=>void;disabled?:boolean;onBusy?:(busy:boolean)=>void;onData?:(data:{values:Record<string,string>;rows:DraftData['rows']})=>void;requesterName?:string;saveTarget?:HTMLElement|null;wizard?:boolean;onSavedState?:(saved:boolean)=>void;intakeSource?:ConfirmedIntake}){
 const base='/v1/dossiers/'+encodeURIComponent(dossier.id),[caseCode,setCase]=useState(reference??''),[values,setValues]=useState<Record<string,string>>(()=>({currency:'VND',document_date:new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date()),requester:requesterName??''})),[rows,setRows]=useState<DraftData['rows']>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[loaded,setLoaded]=useState(false),[pendingDoc,setPendingDoc]=useState<Doc>(),[savedDoc,setSavedDoc]=useState<Doc>(),[official,setOfficial]=useState(false),[dirty,setDirty]=useState(false),[editCase,setEditCase]=useState(!reference);
 const inFlight=useRef(false),pending=useRef<Pending|undefined>(undefined),abort=useRef<AbortController|undefined>(undefined);
 const [showErrors,setShowErrors]=useState(false),[failedDoc,setFailedDoc]=useState<Doc>(),[previousSaved,setPreviousSaved]=useState<Doc>(),[recovery,setRecovery]=useState(false);
 const lastAttempt=useRef<DraftData|undefined>(undefined),intakeSeed=useRef(false);
 useUnsavedChanges(dirty||!!pending.current||!!lastAttempt.current);
 const problems:Record<string,string>={};
 if(!values.requester?.trim())problems.requester='Nhập tên người đề nghị.';
 if(!values.purpose?.trim())problems.purpose='Nêu nội dung hoặc lý do đề nghị.';
 if(!/^(0|[1-9]\d{0,14})(\.\d{1,6})?$/.test(values.requested??''))problems.requested='Nhập số tiền bằng chữ số, ví dụ 1500000; dùng dấu chấm cho phần thập phân.';
 if(!/^[A-Z]{3}$/.test(values.currency??''))problems.currency='Nhập mã tiền tệ gồm 3 chữ cái, ví dụ VND hoặc USD.';
 async function docs(signal:AbortSignal){
  const items:Doc[]=[];let cursor:string|undefined;
  for(let i=0;i<30;i++){const r=await sessionApi<{items:Doc[];next_cursor?:string}>(base+'/documents?'+new URLSearchParams({limit:'50',...(cursor?{cursor}:{})}),{signal});items.push(...r.data.items);if(!r.data.next_cursor)return items;if(cursor===r.data.next_cursor)throw Error('Danh sách tài liệu lặp trang.');cursor=r.data.next_cursor}
  throw Error('Danh sách tài liệu vượt giới hạn.');
 }
 async function readSaved(saved:Doc,signal:AbortSignal){
  const current=(await sessionApi<D>(base,{signal})).data;
  const grant=(await sessionApi<{url:string;sha256:string;expires_at:string}>(base+'/documents/'+saved.id+'/download',{signal})).data;
  const u=new URL(grant.url,location.origin);
  if(u.origin!==location.origin||u.pathname!==base+'/documents/'+saved.id+'/content'||grant.sha256!==saved.sha256||Date.parse(grant.expires_at)<=Date.now())throw Error('Quyền đọc thông tin đã lưu không hợp lệ.');
  const response=await fetch(u,{credentials:'same-origin',cache:'no-store',redirect:'error',signal});
  if(!response.ok)throw Error('Không đọc được khai báo đã lưu.');
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length>MAX_DRAFT_BYTES||await sha256(bytes)!==saved.sha256)throw Error('Chưa xác nhận được tệp khai báo đã lưu. Nội dung đang nhập vẫn được giữ.');
  const data=readIntakeWorkbook(bytes);
  if(data.dossier_id!==dossier.id||data.revision!==dossier.revision||data.kind!==dossier.kind||data.version!==intakeFileVersion(saved.file_name)?.version||data.version>current.version||current.revision!==dossier.revision)throw Error('Khai báo không thuộc phiên bản hồ sơ này.');
  return data;
 }
 function applyValues(data:DraftData){setValues(data.values);setRows(data.rows);setCase(data.case_code);setEditCase(false);onReference(data.case_code)}
 async function load(interactive=true){
  if(inFlight.current||pending.current||dirty&&(!interactive||!window.confirm('Tải lại sẽ thay thông tin chưa lưu bằng bản đã lưu. Bạn có muốn tải lại?')))return;
  inFlight.current=true;setBusy(true);setError('');setNotice('');setLoaded(false);setSavedDoc(undefined);
  const c=new AbortController();abort.current=c;
  try{
   const pin=await sessionApi<unknown>(base+'/revision-form',{signal:c.signal});
   if(c.signal.aborted||abort.current!==c)return;
   if(pin.data!==null){setOfficial(true);setLoaded(true);onMode('official');return}
   setOfficial(false);onMode('draft');const list=await docs(c.signal);
   if(c.signal.aborted||abort.current!==c)return;
   const candidates=list.filter(d=>d.kind===intakeDocumentKind&&d.revision===dossier.revision&&String(d.state)!=='SUPERSEDED'&&intakeFileVersion(d.file_name)?.revision===dossier.revision).sort((a,b)=>intakeFileVersion(b.file_name)!.version-intakeFileVersion(a.file_name)!.version);
   const latest=candidates[0];
   setPreviousSaved(candidates.find(d=>d.id!==latest?.id&&['CLEAN','EXTRACTED'].includes(d.state)));setFailedDoc(undefined);
   setPendingDoc(latest&&['PENDING_UPLOAD','QUARANTINED','PROCESSING'].includes(latest.state)?latest:undefined);
   if(latest&&['FAILED','REJECTED'].includes(latest.state)){
    setFailedDoc(latest);setDirty(v=>v||!!lastAttempt.current);
    setError('Lần lưu mới nhất chưa đạt kiểm tra. Thông tin đang nhập được giữ nguyên; hãy kiểm tra và lưu lại hoặc chủ động dùng bản lưu trước.');
    setLoaded(true);return;
   }
   if(latest&&['CLEAN','EXTRACTED'].includes(latest.state)){
    const data=await readSaved(latest,c.signal);if(c.signal.aborted||abort.current!==c)return;
    applyValues(data);setSavedDoc(latest);setDirty(false);lastAttempt.current=undefined;setNotice('Đã lưu thông tin.');
   }
   if(!latest&&!intakeSeed.current&&intakeSource){
    intakeSeed.current=true;const seed=candidateValues(intakeSource.candidates);
    if(Object.keys(seed).length){setValues(old=>({...old,...seed}));setDirty(true);setNotice('Đã điền đề xuất từ tài liệu. Kiểm tra và lưu thông tin để tiếp tục.')}
   }
   setLoaded(true);
  }catch(e){if(!c.signal.aborted&&abort.current===c){setError(message(e));onMode('error')}}
  finally{if(abort.current===c){abort.current=undefined;inFlight.current=false;if(!c.signal.aborted)setBusy(false)}}
 }
 async function restorePrevious(){
  if(!previousSaved||inFlight.current||pending.current||dirty&&!window.confirm('Dùng bản lưu trước sẽ thay nội dung đang nhập. Bạn có muốn tiếp tục?'))return;
  inFlight.current=true;setBusy(true);setError('');const c=new AbortController();abort.current=c;
  try{
   const data=await readSaved(previousSaved,c.signal);if(c.signal.aborted||abort.current!==c)return;
   applyValues(data);setSavedDoc(undefined);setPendingDoc(undefined);setFailedDoc(undefined);setPreviousSaved(undefined);lastAttempt.current=undefined;setLoaded(true);setDirty(true);onMode('draft');
   setNotice('Đã đưa bản lưu trước vào biểu mẫu. Kiểm tra và bấm Lưu để tạo lần lưu mới.');
  }catch(e){if(!c.signal.aborted&&abort.current===c)setError(message(e))}
  finally{if(abort.current===c){abort.current=undefined;inFlight.current=false;if(!c.signal.aborted)setBusy(false)}}
 }
 // Release only the cancelled read; StrictMode/Fast Refresh must be able to start its replacement.
 useEffect(()=>{void load(false);return()=>{const c=abort.current;if(c){c.abort();if(abort.current===c){abort.current=undefined;inFlight.current=false;setBusy(false)}}}},[dossier.id,dossier.revision]);
 useEffect(()=>{if(!pendingDoc||pendingDoc.state==='PENDING_UPLOAD'||busy||pending.current)return;const timer=window.setTimeout(()=>void load(false),3000);return()=>clearTimeout(timer)},[pendingDoc,busy]);
 useEffect(()=>{onBusy?.(busy||!!pending.current);return()=>onBusy?.(false)},[busy,onBusy]);
 useEffect(()=>{onData?.({values,rows})},[values,rows,onData]);
 useEffect(()=>{onSavedState?.(loaded&&!!savedDoc&&!dirty&&!pendingDoc&&!pending.current&&!failedDoc&&!error)},[loaded,savedDoc,dirty,pendingDoc,failedDoc,error,onSavedState]);
 const patch=(key:string,v:string)=>{setValues(old=>({...old,[key]:v}));setDirty(true);setNotice('')};
 function choose(code:string){setCase(code);onReference(code);setDirty(true);setNotice('');setEditCase(false)}
 async function post<T>(path:string,body:unknown,p:Pending,step:string){
  const command=p.command??{path,body:body===undefined?undefined:JSON.stringify(body),version:p.version,key:p.key+'-'+step+'-'+p.attempt,step};
  if(command.path!==path||command.step!==step)throw Error('Cần xác nhận lần lưu trước khi tiếp tục.');
  p.command=command;
  try{
   const r=await sessionApi<T>(command.path,{method:'POST',headers:{'Idempotency-Key':command.key,'If-Finance-Version':command.version},body:command.body});
   if(!r.version)throw Error('Chưa nhận được phiên bản xác nhận. Hãy thử lại cùng yêu cầu.');
   p.version=r.version;p.command=undefined;return r.data;
  }catch(e){
   if(e instanceof ApiError&&e.status<500&&e.status!==429){p.command=undefined;if(e.status===409&&p.intent)setRecovery(true)}
   throw e;
  }
 }
 async function recoverPending(){
  const p=pending.current;
  if(!p?.intent||p.command||inFlight.current||disabled)return;
  inFlight.current=true;setBusy(true);setError('');let resume=false;const c=new AbortController();abort.current=c;
  try{
   const fresh=await sessionApi<D>(base,{signal:c.signal});
   if(c.signal.aborted||abort.current!==c)return;
   if(!fresh.version||fresh.data.status!=='DRAFT'||fresh.data.revision!==p.data.revision||fresh.data.kind!==p.data.kind)throw Error('Hồ sơ đã đổi trạng thái hoặc phiên bản. Thông tin lần lưu vẫn được giữ để kiểm tra.');
   const list=await docs(c.signal),document=list.find(d=>d.id===p.intent?.document_id);
   if(c.signal.aborted||abort.current!==c)return;
   if(!document||document.kind!==intakeDocumentKind||document.revision!==p.data.revision||document.sha256!==p.sha||document.file_name!==intakeFilename(p.data.revision,p.data.version))throw Error('Chứng từ của lần lưu đã thay đổi. Chưa thể tự động tiếp tục.');
   if(['CLEAN','EXTRACTED'].includes(document.state)){
    const data=await readSaved(document,c.signal);if(c.signal.aborted||abort.current!==c)return;
    applyValues(data);pending.current=undefined;lastAttempt.current=undefined;setPendingDoc(undefined);setSavedDoc(document);setFailedDoc(undefined);setDirty(false);setRecovery(false);setLoaded(true);setNotice('Đã xác nhận thông tin được lưu.');onNext(data.case_code);
   }else if(['QUARANTINED','PROCESSING'].includes(document.state)){
    pending.current=undefined;lastAttempt.current=p.data;setPendingDoc(document);setSavedDoc(undefined);setDirty(false);setRecovery(false);setNotice('Thông tin đã được tiếp nhận và đang kiểm tra an toàn.');onNext(p.data.case_code);
   }else if(document.state==='PENDING_UPLOAD'){
    p.version=fresh.version;p.grant=undefined;p.uploaded=false;p.attempt+=1;setRecovery(false);setNotice('Đã cập nhật lần tải; đang tiếp tục lưu đúng thông tin trước đó.');resume=true;
   }else if(['FAILED','REJECTED'].includes(document.state)){
    pending.current=undefined;lastAttempt.current=p.data;setPendingDoc(undefined);setSavedDoc(undefined);setFailedDoc(document);setPreviousSaved(list.filter(d=>d.id!==document.id&&d.kind===intakeDocumentKind&&d.revision===p.data.revision&&['CLEAN','EXTRACTED'].includes(d.state)&&intakeFileVersion(d.file_name)?.revision===p.data.revision).sort((a,b)=>intakeFileVersion(b.file_name)!.version-intakeFileVersion(a.file_name)!.version)[0]);setDirty(true);setRecovery(false);
    setError('Lần lưu chưa đạt kiểm tra. Thông tin vẫn được giữ; kiểm tra nội dung rồi lưu lại.');
   }else throw Error('Lần lưu này không còn ở trạng thái có thể tiếp tục. Thông tin đang nhập vẫn được giữ.');
  }catch(e){if(!c.signal.aborted&&abort.current===c)setError(message(e))}
  finally{if(abort.current===c){abort.current=undefined;inFlight.current=false;if(!c.signal.aborted)setBusy(false)}}
  if(resume&&!c.signal.aborted)void save();
 }
 async function save(){
  if(inFlight.current||disabled||!loaded||pendingDoc||dossier.status!=='DRAFT'||import.meta.env.VITE_DEV_READONLY==='true')return;
  if(savedDoc&&!dirty&&!pending.current){onNext(caseCode);return}
  if(!pending.current&&Object.keys(problems).length){setShowErrors(true);setError('Chưa lưu: hoàn thiện các thông tin được đánh dấu.');document.getElementById('draft-'+dossier.id+'-'+Object.keys(problems)[0])?.focus();return;}
  inFlight.current=true;setBusy(true);setError('');setNotice('');
  try{
   let p=pending.current;
   if(!p){
    const pin=await sessionApi<unknown>(base+'/revision-form');if(pin.data!==null)throw Error('Hồ sơ đã có biểu mẫu chính thức. Làm mới.');
    const fresh=await sessionApi<D>(base);if(!fresh.version||fresh.data.status!=='DRAFT'||fresh.data.revision!==dossier.revision||fresh.data.kind!==dossier.kind)throw Error('Hồ sơ đã thay đổi. Làm mới trước khi lưu.');
    const data:DraftData={format:'NV_DRAFT_INTAKE_V1',dossier_id:dossier.id,kind:dossier.kind as IntakeKind,revision:dossier.revision,version:fresh.data.version,case_code:caseCode,values,rows};
    const file=makeIntakeWorkbook(data),sha=await sha256(file),b64=btoa(String.fromCharCode(...Uint8Array.from(sha.match(/../g)!,x=>parseInt(x,16))));
    p={data,file,sha,b64,version:fresh.version,key:crypto.randomUUID(),attempt:0};pending.current=p;
   }
   if(!p.intent){setNotice('Đang lưu thông tin khai báo…');p.intent=await post<Intent>(base+'/documents',{file_name:intakeFilename(p.data.revision,p.data.version),mime:intakeMime,bytes:p.file.length,sha256:p.sha,kind:intakeDocumentKind},p,'intent');if(p.intent.required_sha256!==p.sha||!p.intent.document_id)throw Error('Biên nhận tài liệu không hợp lệ.')}
   const path=base+'/documents/'+p.intent.document_id;
   if(!p.grant){p.grant=await post<Grant>(path+'/upload-grants',undefined,p,'grant');if(p.grant.document_id!==p.intent.document_id||p.grant.content_type!==intakeMime||p.grant.checksum_sha256_base64!==p.b64)throw Error('Quyền tải lên không hợp lệ.')}
   if(!p.uploaded){const g=p.grant,u=new URL(g.upload_url);if(u.protocol!=='https:'||u.username||u.password||u.origin===location.origin||u.hostname==='upload.synthetic.local')throw Error('Lần tải chưa hợp lệ. Kiểm tra lại lần lưu trước khi tiếp tục.');if(Date.parse(g.expires_at)<=Date.now()){setRecovery(true);throw Error('Lần tải đã hết hạn. Bấm Khôi phục lần lưu để tiếp tục với đúng thông tin đã nhập.');}
    const r=await fetch(u,{method:'PUT',headers:{'Content-Type':intakeMime,'If-None-Match':'*','x-amz-checksum-sha256':p.b64},body:Uint8Array.from(p.file).buffer,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'});if(!r.ok&&r.status!==412)throw Error('Kho tài liệu từ chối ('+r.status+').');p.uploaded=true
   }
   const job=await post<components['schemas']['Job']>(path+'/finalize',{sha256:p.sha,generation:p.grant.generation},p,'finalize');
   if(!job.id)throw Error('Thiếu biên nhận kiểm tra an toàn.');
   pending.current=undefined;lastAttempt.current=p.data;setSavedDoc(undefined);setFailedDoc(undefined);setRecovery(false);setNotice('Thông tin đã được tiếp nhận; đang kiểm tra an toàn.');
   setPendingDoc({id:p.intent.document_id,dossier_id:dossier.id,kind:intakeDocumentKind,file_name:intakeFilename(p.data.revision,p.data.version),sha256:p.sha,state:'QUARANTINED',revision:dossier.revision} as Doc);
   setDirty(false);onNext(p.data.case_code);
  }catch(e){setError(message(e));const p=pending.current;if(p?.intent&&!p.command)setRecovery(true);if(e instanceof ApiError&&e.status<500&&e.status!==429&&!p?.intent)pending.current=undefined}
  finally{inFlight.current=false;setBusy(false)}
 }
 const frozen=disabled||busy||!loaded||!!pending.current||!!pendingDoc;
 const candidates=intakeCases.filter(c=>c.kind===dossier.kind);
 if(official)return null;
 const selectedCase=candidates.find(c=>c.code===caseCode);
 const essential=['requester','department','document_date','purpose','requested','currency','method'];
 const renderField=([k,l]:typeof fields[number])=>{
  const required=['requester','purpose','requested','currency'].includes(k),invalid=showErrors&&!!problems[k],fieldId='draft-'+dossier.id+'-'+k;
  const description=k==='requested'?'Số tiền theo đơn vị tiền đã chọn.':k==='purpose'?'Mô tả ngắn công việc hoặc khoản chi cần xử lý.':undefined;
  const accessibility={'aria-required':required,'aria-invalid':invalid,'aria-describedby':invalid?fieldId+'-error':description?fieldId+'-hint':undefined};
  return <label key={k} className={'nv-intake-field nv-intake-field-'+k}>
   <span className="nv-intake-field-heading"><span className="nv-intake-field-name">{l}</span><small className={required?'nv-intake-required':'nv-intake-optional'}>{required?'Bắt buộc':'Tùy chọn'}</small></span>
   {k==='purpose'||k==='note'?<Textarea id={fieldId} {...accessibility} rows={2} maxLength={1000} value={values[k]??''} placeholder={k==='purpose'?'Mô tả ngắn công việc hoặc khoản chi cần xử lý':undefined} onChange={e=>patch(k,e.target.value)}/>:k==='method'?<Select id={fieldId} {...accessibility} value={values[k]??''} onChange={e=>patch(k,e.target.value)}><option value="">Chọn</option><option>Chuyển khoản</option><option>Tiền mặt</option></Select>:<Input id={fieldId} {...accessibility} maxLength={k==='currency'?3:1000} type={k==='document_date'||k==='deadline'?'date':'text'} inputMode={k==='requested'?'decimal':undefined} value={values[k]??''} onChange={e=>patch(k,k==='currency'?e.target.value.toUpperCase():e.target.value)} placeholder={k==='requested'?'VD: 1500000':undefined}/>}
   {description&&!invalid&&<span className="sr-only" id={fieldId+'-hint'}>{description}</span>}
   {invalid&&<small className="nv-intake-field-error" id={fieldId+'-error'} role="alert">{problems[k]}</small>}
  </label>
 };

 return <Panel className="nv-nv-information nv-intake-compact">
 <Row className="nv-intake-heading justify-between"><h2>Thông tin hồ sơ</h2><span role="status">{busy?'Đang xử lý…':pending.current?'Chưa xác nhận kết quả lưu':dirty?'Có thay đổi chưa lưu':loaded&&savedDoc&&!pendingDoc&&!failedDoc&&!error?'Đã lưu thông tin':''}</span></Row>
 {error&&<Alert tone="danger">{error} <Button disabled={busy||!!pending.current} onClick={()=>void load()}>Thử tải lại</Button></Alert>}
 {!loaded&&!error&&<p role="status">Đang tải thông tin hồ sơ…</p>}
 {notice&&<p role="status">{notice}</p>}
 {intakeSource&&<details className="nv-intake-disclosure"><summary>Nguồn dữ liệu đề xuất · {intakeSource.file.name}</summary><div className="nv-intake-source-list">{intakeSource.candidates.map(c=><div key={c.key}><strong>{c.label}: {c.value}</strong><small>{c.location} · {c.raw}</small></div>)}{!intakeSource.candidates.length&&<small>Chưa có giá trị nhận diện đủ căn cứ.</small>}<small>Đề xuất chưa được xác minh, dữ liệu tài chính chỉ được ghi nhận khi lưu qua máy chủ.</small></div></details>}
 {recovery&&pending.current&&!pending.current.command&&<Alert tone="warning">Lần tải cần được cập nhật trước khi tiếp tục. <Button disabled={busy||disabled} onClick={()=>void recoverPending()}>Khôi phục lần lưu</Button></Alert>}
 {(failedDoc||pendingDoc)&&previousSaved&&<Button disabled={busy||!!pending.current} onClick={()=>void restorePrevious()}>Dùng bản lưu trước</Button>}
 {pendingDoc&&<Alert tone="info">{pendingDoc.state==='PENDING_UPLOAD'?'Lần lưu trước chưa tải xong. Liên hệ người quản trị để kiểm tra lần lưu trước.':'Thông tin đã được tiếp nhận, đang kiểm tra an toàn. Có thể tiếp tục bổ sung chứng từ.'} </Alert>}
 <fieldset disabled={frozen} className="nv-nv-fields nv-intake-grid">
 {(!wizard||!selectedCase)&&<div className="nv-nv-wide nv-nv-kindline">{selectedCase&&!editCase?<Row className="justify-between"><div><small>Trường hợp nghiệp vụ</small><strong className="block">{intakeLabel(selectedCase)}</strong></div>{!wizard&&<Button onClick={()=>setEditCase(true)}>Đổi trường hợp</Button>}</Row>:<label>Trường hợp nghiệp vụ<Select value={caseCode} onChange={e=>choose(e.target.value)}><option value="">Chọn nghiệp vụ</option>{candidates.map(c=><option value={c.code} key={c.code}>{intakeLabel(c)}</option>)}</Select></label>}</div>}
 {essential.map(k=>renderField(fields.find(f=>f[0]===k)!))}
 {values.method==='Chuyển khoản'&&<>{fields.filter(([k])=>['beneficiary','account_number','bank'].includes(k)).map(renderField)}</>}
 <details className="nv-nv-wide nv-intake-disclosure"><summary>Thông tin bổ sung (nếu có)</summary><div className="nv-intake-grid nv-intake-extra">{fields.filter(([k])=>!essential.includes(k)&&(values.method!=='Chuyển khoản'||!['beneficiary','account_number','bank'].includes(k))).map(renderField)}</div></details>
 </fieldset>
 <details className="nv-intake-disclosure" open={rows.length?true:undefined}><summary>Bảng kê chi phí ({rows.length} dòng)</summary>
 <Row><Button disabled={frozen||rows.length>=30} onClick={()=>{setRows(r=>[...r,emptyRow()]);setDirty(true)}}>＋ Thêm dòng</Button></Row>
 <TableFrame><table><thead><tr><th>Nội dung</th><th>Số lượng</th><th>Đơn giá</th><th>Thành tiền</th><th/></tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{(['description','quantity','unit_price','amount'] as const).map((k,j)=><td key={k}><Input aria-label={['Nội dung','Số lượng','Đơn giá','Thành tiền'][j]+' dòng '+(i+1)} disabled={frozen} value={r[k]} maxLength={k==='description'?500:24} inputMode={k==='description'?'text':'decimal'} onChange={e=>{setRows(v=>v.map((a,n)=>n===i?{...a,[k]:e.target.value}:a));setDirty(true)}}/></td>)}<td><Button disabled={frozen} onClick={()=>{setRows(v=>v.filter((_,j)=>j!==i));setDirty(true)}}>Xóa</Button></td></tr>)}</tbody></table></TableFrame>
 </details>
 {saveTarget?createPortal(<Button variant="primary" busy={busy} disabled={disabled||!loaded||!!pendingDoc||!caseCode||(recovery&&!!pending.current&&!pending.current.command)||(!wizard&&!dirty&&!!savedDoc&&!pending.current)||dossier.status!=='DRAFT'||import.meta.env.VITE_DEV_READONLY==='true'} onClick={()=>void save()}>{pending.current?'Thử lại lưu hồ sơ':wizard?'Lưu và tiếp tục':savedDoc&&!dirty?'Đã lưu hồ sơ':'Lưu hồ sơ'}</Button>,saveTarget):<Button variant="primary" busy={busy} disabled={disabled||!loaded||!!pendingDoc||!caseCode||(recovery&&!!pending.current&&!pending.current.command)||(!wizard&&!dirty&&!!savedDoc&&!pending.current)||dossier.status!=='DRAFT'||import.meta.env.VITE_DEV_READONLY==='true'} onClick={()=>void save()}>{pending.current?'Thử lại lưu hồ sơ':wizard?'Lưu và tiếp tục':savedDoc&&!dirty?'Đã lưu hồ sơ':'Lưu hồ sơ'}</Button>}
 </Panel>;
}
