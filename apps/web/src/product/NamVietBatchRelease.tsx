import {useEffect,useRef,useState} from 'react';
import {Alert,Badge,Button,Checkbox,Dialog,Input,Panel,Row,Select,TableFrame} from '../ui-kit';
import {navigate} from './DossierPages';
import type {SessionScope} from './navigation';
import {sessionApi,message} from './sessionApi';
import {releasePackage} from './reference-packages/namviet-release-package';
import {cases,kinds,labels,policyHashAllowed,verifiedTemplate,draftBody,exactBatch,exactRuntime,keyFor,type Kind,type Policy,type PolicyDetail,type Entry,type Runtime,type Component,type SourceReceipt,type Stage,type Selection} from './namviet-release';
type Directory={id:string;name:string;kind:'POSITION'|'DEPARTMENT'};
type Choice={policy:Policy;detail:PolicyDetail;version:string|null};
const blank=():Selection=>({form:'',workflow:'',templates:[]});
const stepNames=['Trưởng đơn vị xác nhận','Kế toán thanh toán kiểm tra','Kế toán trưởng duyệt','PTGĐ/CTQ duyệt chi'];
type Mode='prepare'|'submit'|'publish'|'activate';
const modes:Record<Mode,string>={prepare:'Lưu các loại hồ sơ đủ cấu hình',submit:'Trình duyệt toàn bộ gói',publish:'Ban hành 3 chính sách',activate:'Kích hoạt 19 loại hồ sơ'};
async function product<T>(path:string,signal:AbortSignal,init:RequestInit={}){
 const r=await fetch('/product-api/'+path,{...init,signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!r.ok)throw Error('Máy chủ từ chối ('+r.status+')');
 return await r.json() as T;
}
async function entriesAll(signal:AbortSignal){
 const all:Entry[]=[];let after='';
 for(let i=0;i<30;i++){
  const p=await product<{items:Entry[];next_after?:string}>('dossier-types?'+new URLSearchParams({limit:'50',after}),signal);
  all.push(...p.items);if(!p.next_after)return all;if(p.next_after===after)throw Error('Danh mục lặp trang.');after=p.next_after;
 }throw Error('Danh mục vượt giới hạn kiểm tra.');
}
async function policiesAll(signal:AbortSignal){
 const all:Policy[]=[];let cursor='';
 for(let i=0;i<30;i++){
  const p=(await sessionApi<{items:Policy[];next_cursor?:string}>('/v1/policies?'+new URLSearchParams({limit:'50',...(cursor?{cursor}:{})}),{signal})).data;
  all.push(...p.items);if(!p.next_cursor)return all;if(p.next_cursor===cursor)throw Error('Danh mục chính sách lặp trang.');cursor=p.next_cursor;
 }throw Error('Danh mục vượt giới hạn kiểm tra.');
}
export function NamVietBatchRelease({scope,onRefresh}:{scope:SessionScope;onRefresh:()=>void}){
 const admin=scope.roles.includes('POLICY_ADMIN'),checker=scope.roles.includes('FINANCE_APPROVER');
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[log,setLog]=useState<string[]>([]);
 const [choices,setChoices]=useState<Choice[]>([]),[chosen,setChosen]=useState<Record<string,string>>({}),[components,setComponents]=useState<Record<string,Component[]>>({}),[receipts,setReceipts]=useState<Record<string,SourceReceipt>>({}),[directory,setDirectory]=useState<Directory[]>([]),[positions,setPositions]=useState<string[]>(['','','','']);
 const [entries,setEntries]=useState<Entry[]>([]),[runtime,setRuntime]=useState<Runtime[]>([]),[selections,setSelections]=useState<Record<string,Selection>>({}),[confirm,setConfirm]=useState<Mode>(),[accepted,setAccepted]=useState(false),[reason,setReason]=useState('');
 const controller=useRef<AbortController|null>(null);
 useEffect(()=>()=>controller.current?.abort(),[]);
 const append=(s:string)=>setLog(v=>[...v,s]);
 async function run(task:(signal:AbortSignal)=>Promise<void>){
  if(controller.current)return;const c=new AbortController();controller.current=c;setBusy(true);setError('');
  try{await task(c.signal)}catch(e){if(!c.signal.aborted)setError(message(e))}finally{if(controller.current===c){controller.current=null;setBusy(false)}}
 }
 async function load(signal:AbortSignal){
  const policies=await policiesAll(signal);
  const related=policies.filter(p=>p.company_id===scope.company_id&&policyHashAllowed(p.hash)&&!['REVOKED','RETIRED'].includes(p.state));
  const verified:Choice[]=[];
  for(const policy of related){const r=await sessionApi<PolicyDetail>('/v1/policies/'+policy.id+'/configuration',{signal});if(r.data.id!==policy.id||r.data.company_id!==scope.company_id||r.data.version!==policy.version||r.data.state!==policy.state)throw Error('Chính sách đã thay đổi. Tải lại.');verified.push({policy,detail:r.data,version:r.version})}
  const next:Record<string,string>={};
  for(const kind of kinds){const same=verified.filter(c=>c.detail.dossier_kind===kind);const prior=same.find(x=>x.policy.id===chosen[kind]);if(prior)next[kind]=prior.policy.id;else if(same.length===1)next[kind]=same[0].policy.id}
  const es=admin?await entriesAll(signal):[];
  const rt=checker?(await product<{items:Runtime[]}>('dossier-types/runtime?checker=true',signal)).items:[];
  const ds=admin?(await product<{items:Directory[]}>('dossier-types/approval-directory',signal)).items:[];
  setChoices(verified);setChosen(next);setEntries(es);setRuntime(rt);setDirectory(ds.filter(d=>d.kind==='POSITION'));
  await loadComponents(signal,verified,next);
 }
 async function loadComponents(signal:AbortSignal,all:Choice[],mapping:Record<string,string>){
  const sets:Record<string,Component[]>={},rs:Record<string,SourceReceipt>={};
  if(admin)for(const id of Object.values(mapping)){
   const p=all.find(c=>c.policy.id===id);
   if(!p||p.policy.state!=='DRAFT'||p.detail.author_id!==scope.actor_id)continue;
   const result=await product<{items:Component[]}>('dossier-types/components?'+new URLSearchParams({policy_id:id}),signal);
   sets[id]=result.items;
   for(const c of result.items.filter(c=>c.role==='TEMPLATE')){
    const r=await sessionApi<SourceReceipt>('/v1/templates/'+c.family_id,{signal});rs[c.id]=r.data;
   }
  }
  setComponents(sets);setReceipts(rs);
 }
 function selectPolicy(k:string,id:string){const next={...chosen,[k]:id};setChosen(next);setSelections({});void run(signal=>loadComponents(signal,choices,next))}
 function setSelection(code:string,change:Partial<Selection>){setSelections(s=>({...s,[code]:{...(s[code]??blank()),...change}}))}
 const stages:Stage[]=positions.map((id,i)=>({code:'NV_STAGE_'+(i+1),name:stepNames[i],position_id:id,department_mode:i===0?'dossier':'company',department_id:null,minimum:null}));
 const stageOK=positions.every(id=>directory.some(d=>d.id===id))&&new Set(positions).size===positions.length;
 const chosenPolicies=kinds.map(k=>choices.find(p=>p.policy.id===chosen[k]&&p.detail.dossier_kind===k));
 const allChosen=chosenPolicies.every(Boolean);
 const caseRows=cases.map(c=>{
  const existing=entries.find(e=>e.code===c.code),p=chosen[c.kind],set=components[p]??[],s=selections[c.code]??blank();
  const blocked=c.source_templates.some(t=>!t.source_key);
  const ready=!existing&&!blocked&&stageOK&&!!set.find(f=>f.id===s.form&&f.role==='FORM')&&!!set.find(f=>f.id===s.workflow&&f.role==='WORKFLOW')&&s.templates.length===c.source_templates.length&&c.source_templates.every((t,i)=>verifiedTemplate(set.find(f=>f.id===s.templates[i]),receipts[s.templates[i]],p,t.source_key));
  return {c,existing,p,set,s,blocked,ready};
 });
 const ready=caseRows.filter(r=>r.ready);
 const submitOK=admin&&allChosen&&chosenPolicies.every(p=>p&&['DRAFT','IN_REVIEW','PUBLISHED'].includes(p.policy.state)&&p.detail.author_id===scope.actor_id)&&chosenPolicies.some(p=>p?.policy.state==='DRAFT')&&exactBatch(entries,chosen);
 const publishOK=checker&&allChosen&&chosenPolicies.every(p=>p&&['IN_REVIEW','PUBLISHED'].includes(p.policy.state)&&p.detail.author_id!==scope.actor_id)&&chosenPolicies.some(p=>p?.policy.state==='IN_REVIEW');
 const targets=exactRuntime(runtime,chosen).filter(r=>!r.active);
 const activateOK=checker&&exactRuntime(runtime,chosen).length===cases.length&&targets.length>0;
 function request(mode:Mode){setConfirm(mode);setAccepted(false);setReason('');setError('')}
 function execute(){
  const mode=confirm;if(!mode||!accepted||reason.trim().length<5)return;
  const memo=reason.trim();setConfirm(undefined);setLog([]);
  void run(async signal=>{
   const scopeKey=scope.company_id+':'+scope.actor_id;
   if(mode==='prepare'){
    if(!admin||!ready.length)throw Error('Không có hồ sơ đủ điều kiện.');
    for(const r of ready){const body=draftBody(r.c,r.p,r.s,stages);const receipt=await product<Entry>('dossier-types',signal,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':await keyFor(scopeKey,'dossier-types',body)},body:JSON.stringify(body)});if(receipt.code!==r.c.code||receipt.policy_id!==r.p||receipt.version!==1)throw Error('Biên nhận không khớp: '+r.c.code);append('Đã lưu nháp '+receipt.code+' v'+receipt.version)}
   }else if(mode==='submit'||mode==='publish'){
    if(mode==='submit'?!submitOK:!publishOK)throw Error('Điều kiện trình duyệt / ban hành đã thay đổi.');
    if(mode==='submit'&&!exactBatch(await entriesAll(signal),chosen))throw Error('Danh mục hồ sơ đã thay đổi.');
    for(const selection of chosenPolicies){
     if(!selection)throw Error('Thiếu chính sách.');
     const p=selection.policy,path='/v1/policies/'+p.id+'/'+mode;
     if(p.state!==(mode==='submit'?'DRAFT':'IN_REVIEW')){append(p.name+' đã ở '+p.state);continue}
     const fresh=await sessionApi<Policy>('/v1/policies/'+p.id,{signal});
     if(!fresh.version||fresh.data.version!==p.version||fresh.data.state!==p.state||!policyHashAllowed(fresh.data.hash))throw Error('Chính sách đã thay đổi: '+p.name);
     const body=mode==='submit'?{reason:memo}:{reason:memo,effective_from:p.effective_from};
     if(mode==='publish'&&!p.effective_from)throw Error('Thiếu ngày hiệu lực.');
     const receipt=await sessionApi<Policy>(path,{method:'POST',signal,headers:{'Idempotency-Key':await keyFor(scopeKey,path,body,fresh.version),'If-Finance-Version':fresh.version},body:JSON.stringify(body)});
     if(receipt.data.id!==p.id||receipt.data.state!==(mode==='submit'?'IN_REVIEW':'PUBLISHED'))throw Error('Biên nhận trạng thái không khớp.');
     append(p.name+' → '+receipt.data.state);
    }
   }else{
    if(!activateOK)throw Error('Chưa đủ 19 phiên bản tương thích.');
    const current=(await product<{items:Runtime[]}>('dossier-types/runtime?checker=true',signal)).items;
    if(exactRuntime(current,chosen).length!==cases.length||targets.some(r=>!current.some(c=>c.id===r.id&&c.version===r.version&&c.compatible)))throw Error('Phiên bản kiểm duyệt đã thay đổi.');
    for(const t of targets){
     if(current.find(c=>c.id===t.id)?.active){append(t.code+' đã kích hoạt');continue}
     const receipt=await product<{id:string;activated:boolean}>('dossier-types/'+t.id+'/activate',signal,{method:'POST'});
     if(receipt.id!==t.id||!receipt.activated)throw Error('Biên nhận không khớp: '+t.code);append('Đã kích hoạt '+t.code+' v'+t.version);
    }
   }
   await load(signal);onRefresh();
  });
 }
 if(!admin&&!checker)return null;
 return <Panel><Row className="justify-between"><strong>Khởi tạo & ban hành gói Nam Việt 2025</strong><Button variant="primary" onClick={()=>{setOpen(true);void run(load)}}>Mở quy trình tập trung</Button></Row>
 <Dialog title="Khởi tạo và ban hành tập trung · TCKT/QT-01" size="wide" open={open} onClose={()=>{if(!busy){setOpen(false);setConfirm(undefined)}}} footer={<Button disabled={busy} onClick={()=>setOpen(false)}>Đóng</Button>}>
 <Alert tone="info">Gói {releasePackage.key} được trích từ database Finance tại lần build này. Chỉ lưu và chuyển trạng thái qua API có xác thực. Ban hành cần người kiểm duyệt độc lập. Các thao tác theo lô không phải một giao dịch nguyên tử; mỗi kết quả có biên nhận riêng.</Alert>
 <Row className="flex-wrap"><Badge>{choices.length} chính sách nguồn hợp lệ</Badge><Badge>{admin?entries.filter(e=>cases.some(c=>c.code===e.code)).length:'—'} / 19 loại đã lưu</Badge><Badge>{checker?runtime.filter(r=>r.active&&r.compatible&&cases.some(c=>c.code===r.code)).length:'—'} / 19 kích hoạt</Badge><Button disabled={busy} onClick={()=>void run(load)}>Kiểm tra lại</Button></Row>
 {error&&<Alert tone="danger">{error} — kiểm tra biên nhận và tải lại trước khi tiếp tục.</Alert>}
 {busy&&<p role="status">Đang xử lý với máy chủ…</p>}
 {!choices.length&&!busy&&<Alert tone="warning">Chưa có chính sách gắn đúng tài liệu nguồn gốc. Tải quy trình đã ký ở mục Tài liệu nguồn, xác minh bằng chứng và tạo chính sách nháp trước. <Button onClick={()=>{setOpen(false);navigate('/admin/policies')}}>Mở chính sách</Button></Alert>}
 <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">{kinds.map(k=><label key={k}>{labels[k]}<Select disabled={busy} value={chosen[k]??''} onChange={e=>selectPolicy(k,e.target.value)}><option value="">Chọn chính sách gốc</option>{choices.filter(p=>p.detail.dossier_kind===k).map(p=><option key={p.policy.id} value={p.policy.id}>{p.policy.name} · {p.policy.state} · v{p.policy.version}</option>)}</Select></label>)}</div>
 {admin&&<><strong>Gắn chức vụ thực tế cho các cấp phê duyệt</strong>{!directory.length&&!busy&&<Alert tone="warning">Chưa có chức vụ trong tổ chức. <Button onClick={()=>{setOpen(false);navigate('/admin/organization')}}>Thiết lập tổ chức</Button></Alert>}
 <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{stepNames.map((n,i)=><label key={n}>{n}<Select disabled={busy} value={positions[i]} onChange={e=>setPositions(v=>v.map((x,j)=>i===j?e.target.value:x))}><option value="">Chọn chức vụ</option>{directory.map(d=><option key={d.id} value={d.id}>{d.name}</option>)}</Select></label>)}</div>
 <Alert tone="warning">Đối chiếu thẩm quyền từng trường hợp trước khi lưu. M07 và 07-LĐTL chưa có mapping file nguồn độc lập; không tự thay bằng mẫu khác. DOTX/XLSM hiện chưa được backend đăng ký chính thức.</Alert>
 <TableFrame><table><thead><tr><th>Loại hồ sơ</th><th>Form / workflow</th><th>Mẫu xuất gốc</th><th>Trạng thái</th></tr></thead><tbody>{caseRows.map(({c,existing,p,set,s,blocked,ready:ok})=><tr key={c.code}><td><b>{c.code}</b><div>{c.name}</div></td><td>{existing?'Đã lưu':<><Select aria-label={c.code+' biểu mẫu'} value={s.form} disabled={busy||!p} onChange={e=>setSelection(c.code,{form:e.target.value})}><option value="">Chọn form</option>{set.filter(x=>x.role==='FORM').map(f=><option key={f.id} value={f.id}>{f.name} v{f.version}</option>)}</Select><Select aria-label={c.code+' workflow'} value={s.workflow} disabled={busy||!p} onChange={e=>setSelection(c.code,{workflow:e.target.value})}><option value="">Chọn workflow</option>{set.filter(x=>x.role==='WORKFLOW').map(f=><option key={f.id} value={f.id}>{f.name} v{f.version}</option>)}</Select></>}</td><td>{existing?existing.template_version_ids.length+' mẫu':c.source_templates.map((t,i)=><label key={t.code}>{t.code}<Select aria-label={c.code+' '+t.code} disabled={busy||!t.source_key||!p} value={s.templates[i]??''} onChange={e=>{const next=Array.from({length:c.source_templates.length},(_,j)=>s.templates[j]??'');next[i]=e.target.value;setSelection(c.code,{templates:next})}}><option value="">Chọn mẫu đúng SHA</option>{set.filter(f=>verifiedTemplate(f,receipts[f.id],p,t.source_key)).map(f=><option key={f.id} value={f.id}>{f.name} v{f.version}</option>)}</Select></label>)}</td><td><Badge tone={existing||ok?'success':'warning'}>{existing?'Đã lưu nháp':blocked?'Thiếu mẫu nguồn':ok?'Đủ liên kết':'Chưa đủ'}</Badge></td></tr>)}</tbody></table></TableFrame></>}
 {checker&&<TableFrame><table><thead><tr><th>Loại hồ sơ</th><th>Phiên bản</th><th>Trạng thái kiểm duyệt</th></tr></thead><tbody>{cases.map(c=>{const r=runtime.find(x=>x.code===c.code);return <tr key={c.code}><td>{c.code} · {c.name}</td><td>{r?'v'+r.version:'—'}</td><td>{r?.active&&r.compatible?'Đã kích hoạt':r?.compatible?'Có thể kích hoạt':r?'Chưa tương thích':'Chưa thuộc phạm vi duyệt'}</td></tr>})}</tbody></table></TableFrame>}
 <Row className="flex-wrap">{admin&&<><Button disabled={busy||!ready.length} onClick={()=>request('prepare')}>Lưu nháp {ready.length} loại đủ điều kiện</Button><Button variant="primary" disabled={busy||!submitOK} onClick={()=>request('submit')}>Trình duyệt toàn bộ</Button></>}{checker&&<><Button disabled={busy||!publishOK} onClick={()=>request('publish')}>Ban hành 3 chính sách</Button><Button variant="primary" disabled={busy||!activateOK} onClick={()=>request('activate')}>Kích hoạt toàn bộ ({targets.length})</Button></>}</Row>
 {!!log.length&&<Alert tone="info">{log.map((v,i)=><div key={i}>{v}</div>)}</Alert>}
 {confirm&&<Panel className="space-y-2"><strong>{modes[confirm]}</strong><p>Kiểm tra đúng thẩm quyền và phiên bản. Máy chủ có thể từ chối từng bước; không thay trạng thái bằng SQL.</p><label>Lý do / căn cứ<Input value={reason} maxLength={300} onChange={e=>setReason(e.target.value)}/></label><Checkbox checked={accepted} onChange={e=>setAccepted(e.target.checked)} label="Tôi đã kiểm tra cấu hình, tài liệu và thẩm quyền của thao tác này."/><Row><Button onClick={()=>setConfirm(undefined)}>Hủy</Button><Button variant="primary" disabled={!accepted||reason.trim().length<5||busy} onClick={execute}>Xác nhận {modes[confirm].toLowerCase()}</Button></Row></Panel>}
 </Dialog></Panel>
}
