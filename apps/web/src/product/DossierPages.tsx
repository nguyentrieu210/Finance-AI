import {Dialog,Badge,Alert,Loading,Icon,WizardStep,WizardColumns,BusinessCategory,ChoiceGroup,BusinessChoice,SummaryItem,type IconName} from '../ui-kit';
import {namViet2025} from './reference-packages/nam-viet-2025';
import {Panel,Row,TableFrame} from '../ui-kit';
import {CompactCode,Select,Input,Button,DataGrid,FormLayout,Pagination,NavLink,Menu} from '../ui-kit';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {components,operations} from '../generated/api';
import {sessionApi,query,message,ApiError} from './sessionApi';
import {SessionRevisionForm} from './SessionRevisionForm';
import {OriginalTemplateCheck} from './OriginalTemplateCheck';
import {DraftIntakePanel} from './DraftIntakePanel';
import {DocumentPage,type DocumentChecklistSnapshot} from './DocumentPage';
import type {DraftData} from './draft-intake-document';
import {intakeCases,intakeGroup,intakeLabel,findIntakeReference,usableTypes,chooseIntake,intakeBody,detailPath} from './draft-intake';
import {checklistStatus} from './document-checklist';
import {TypeRequirements,VerifiedCalculation} from './DossierWorkspace';
import {PreflightPage} from './PreflightPage';
import {navigateWithGuard} from './useUnsavedChanges';
import {DossierProgress} from './DossierProgress';
type D=components['schemas']['Dossier'];
type Scope=operations['getSessionScope']['responses'][200]['content']['application/json'];
type Page<T>={items:T[];next_cursor?:string};
type CreateBody=operations['createDossier']['requestBody']['content']['application/json'] & {type_id?:string};
type RuntimeType={id:string;code:string;name:string;kind:D['kind'];version:number;active:boolean;compatible:boolean};
type Command='revise'|'reopen'|'cancel';
export const kinds:Record<D['kind'],string>={PAYMENT:'Thanh toán',ADVANCE:'Tạm ứng',SETTLEMENT:'Quyết toán tạm ứng'};
export const statuses:Record<D['status'],string>={DRAFT:'Đang lập',PROCESSING:'Đang xử lý',NEEDS_INPUT:'Cần bổ sung',REVIEWABLE:'Có thể kiểm soát',READY:'Sẵn sàng',EXPORTED:'Đã xuất',HANDED_OFF:'Đã bàn giao',ACCOUNTING_REVIEW:'Kế toán kiểm soát',ACCEPTED:'Đã chấp nhận',RETURNED:'Trả lại',CANCELLED:'Đã hủy'};
export function navigate(to:string){navigateWithGuard(to)}
function usePage<T>(path:string){
 const [page,setPage]=useState<Page<T>>(),[err,setErr]=useState(''),[busy,setBusy]=useState(true),[refresh,rerun]=useState(0);
 useEffect(()=>{const c=new AbortController();setBusy(true);setErr('');setPage(undefined);sessionApi<Page<T>>(path,{signal:c.signal}).then(({data})=>{if(!c.signal.aborted){if(!Array.isArray(data.items))throw Error('Phản hồi danh sách không hợp lệ');setPage(data)}}).catch(e=>{if(!c.signal.aborted)setErr(message(e))}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort()},[path,refresh]);
 return {page,err,busy,reload:()=>rerun(v=>v+1)};
}
export function DossierList({kind,review=false,preferenceScope}:{kind:string;review?:boolean;preferenceScope?:string}){
 const [preferenceKey,setPreferenceKey]=useState<string>();
 useEffect(()=>{let active=true;if(preferenceScope)void crypto.subtle.digest('SHA-256',new TextEncoder().encode(preferenceScope)).then(bytes=>{if(active)setPreferenceKey(Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('')+':'+(review?'review':'dossiers'))}).catch(()=>{});return()=>{active=false}},[preferenceScope,review]);
 const requestedStatus=new URLSearchParams(location.search).get('status')??'';
 const validStatus=Object.hasOwn(statuses,requestedStatus)?requestedStatus:'';
 const [status,setStatus]=useState(validStatus),[cursor,setCursor]=useState('');
 useEffect(()=>{setStatus(validStatus);setCursor('')},[validStatus,kind]);
 const {page,err,busy,reload}=usePage<D>(query(review?'/v1/review/queue':'/v1/dossiers',{limit:'50',cursor,kind:review?undefined:kind,status:review?undefined:status}));
 const filters=!review?<><label>Loại hồ sơ<Select value={kind} onChange={e=>navigate(query('/dossiers',{kind:e.target.value,status}))}><option value="">Tất cả</option>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label><label>Trạng thái<Select value={status} onChange={e=>{setStatus(e.target.value);setCursor('');navigate(query('/dossiers',{kind,status:e.target.value}))}}><option value="">Tất cả</option>{Object.entries(statuses).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label></>:undefined;
 const actions=<><Button type="button" variant="secondary" disabled={busy} onClick={reload}><Icon name="refresh"/>Làm mới</Button>{!review&&<Button type="button" variant="primary" onClick={()=>navigate('/dossiers/new'+(kind?'?kind='+kind:''))}>＋ Tạo hồ sơ</Button>}</>;
 return <Panel>{err&&<p role="alert">{err}</p>}<DataGrid preferenceKey={preferenceKey} selectable rows={page?.items??[]} busy={busy} rowKey={d=>d.id} filters={filters} actions={actions} empty={err?'Không tải được danh sách hồ sơ.':'Không có hồ sơ trong phạm vi bộ lọc.'} columns={[
 {key:'code',label:'Mã hồ sơ',width:180,cell:d=><NavLink to={(review?'/review/':'/dossiers/')+d.id} onNavigate={navigate}><CompactCode value={d.code}/></NavLink>,sortValue:d=>d.code,searchValue:d=>d.code},
 {key:'kind',label:'Loại',width:150,cell:d=>kinds[d.kind],sortValue:d=>kinds[d.kind],searchValue:d=>kinds[d.kind]},
 {key:'status',label:'Trạng thái',width:150,cell:d=>statuses[d.status],sortValue:d=>statuses[d.status],searchValue:d=>statuses[d.status]},
 {key:'revision',label:'Phiên bản',width:90,cell:d=>d.revision,sortValue:d=>String(d.revision),align:'right'},
 {key:'updated',label:'Cập nhật',width:190,cell:d=>new Date(d.updated_at).toLocaleString('vi-VN'),sortValue:d=>d.updated_at}
 ]}/>
 <Pagination previous={!!cursor} next={!!page?.next_cursor} busy={busy} onPrevious={()=>setCursor('')} onNext={()=>setCursor(page?.next_cursor??'')}/></Panel>;
}
const wizardSteps=['Chọn nghiệp vụ','Nhập thông tin','Tải chứng từ','Kiểm tra & hoàn tất'] as const;
const businessCategories=[{kind:'ADVANCE',title:'Tạm ứng',icon:'wallet'},{kind:'SETTLEMENT',title:'Quyết toán',icon:'receipt'},{kind:'PAYMENT',title:'Thanh toán',icon:'truck'}] as const;
const categoryLabel=(kind:D['kind'])=>businessCategories.find(c=>c.kind===kind)!.title;
export function DossierCreate({initial}:{initial:string}){
 const initialKind=Object.hasOwn(kinds,initial)?initial as D['kind']:'PAYMENT';
 const [kind,setKind]=useState<D['kind']>(initialKind),[scope,setScope]=useState<Scope>(),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[uncertain,setUncertain]=useState(false);
 const [reference,setReference]=useState(''),[explicitType,setExplicitType]=useState(''),[category,setCategory]=useState<D['kind']|null>(new URLSearchParams(location.search).has('kind')&&Object.hasOwn(kinds,initial)?initial as D['kind']:null);
 const [catalog,setCatalog]=useState<{items:RuntimeType[];busy:boolean;error:string}>({items:[],busy:true,error:''});
 const pending=useRef<{key:string;body:CreateBody;reference?:string}|null>(null),inflight=useRef(false);
 useEffect(()=>{const c=new AbortController();fetch('/product-api/dossier-types/runtime',{credentials:'same-origin',cache:'no-store',redirect:'error',signal:c.signal}).then(async r=>{if(!r.ok)throw new ApiError(r.status);const v=await r.json() as Page<RuntimeType>;if(!Array.isArray(v.items))throw Error('Danh mục không hợp lệ.');if(!c.signal.aborted)setCatalog({items:v.items,busy:false,error:''})}).catch(e=>{if(!c.signal.aborted)setCatalog({items:[],busy:false,error:message(e)})});return()=>c.abort()},[]);
 useEffect(()=>{const c=new AbortController();sessionApi<Scope>('/v1/session/scope',{signal:c.signal}).then(({data})=>{if(!c.signal.aborted){setScope(data);if(!data.can_create_dossier)setErr('Bạn chưa được cấp quyền lập hồ sơ.')}}).catch(e=>{if(!c.signal.aborted)setErr(message(e))}).finally(()=>{if(!c.signal.aborted)setLoading(false)});return()=>c.abort()},[]);
 const available=usableTypes(catalog.items),selected=chooseIntake(kind,reference,catalog.items),typed=available.find(t=>t.id===(explicitType||selected.type_id)&&t.kind===kind);
 const paymentGroups=[['Thanh toán nhà cung cấp trong nước','Trong nước'],['Thanh toán nhà cung cấp nước ngoài','Nước ngoài'],['Thanh toán các khoản khác','Các khoản khác']] as const;
 const icons:Record<D['kind'],IconName>={ADVANCE:'wallet',SETTLEMENT:'receipt',PAYMENT:'truck'};
 const guide=findIntakeReference(reference,kind),frozen=busy||uncertain||loading||!scope?.can_create_dossier;
 const chooseCase=(c:typeof intakeCases[number])=>{if(frozen||inflight.current)return;setKind(c.kind as D['kind']);setReference(c.code);setExplicitType('');const next=chooseIntake(c.kind as D['kind'],c.code,catalog.items);void save({kind:c.kind as D['kind'],reference:c.code,type_id:next.type_id})};
 async function save(choice?:{kind:D['kind'];reference?:string;type_id?:string}){
  if(import.meta.env.VITE_DEV_READONLY==='true'||inflight.current||!scope?.company_id||!scope.can_create_dossier)return;
  if(!pending.current&&(catalog.busy||(!choice&&!reference&&!explicitType)))return;
  inflight.current=true;setBusy(true);setErr('');
  const p=pending.current??{key:crypto.randomUUID(),body:intakeBody(scope.company_id,choice?.kind??kind,choice?choice.type_id:typed?.id),reference:choice?.reference??guide?.code};pending.current=p;
  try{
   let data:D;
   if(p.body.type_id){const r=await fetch('/product-api/dossiers',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','Idempotency-Key':p.key},body:JSON.stringify({kind:p.body.kind,type_id:p.body.type_id})});if(!r.ok)throw new ApiError(r.status);data=await r.json() as D}
   else data=(await sessionApi<D>('/v1/dossiers',{method:'POST',headers:{'Idempotency-Key':p.key},body:JSON.stringify(p.body)})).data;
   if(!data.id||data.status!=='DRAFT'||data.company_id!==scope.company_id||data.kind!==p.body.kind)throw Error('Biên nhận tạo hồ sơ chưa xác định.');
   pending.current=null;setUncertain(false);navigate(detailPath(data.id,p.reference));
  }catch(e){const unknown=!(e instanceof ApiError)||e.status>=500||e.status===429;setUncertain(unknown);if(!unknown)pending.current=null;setErr(message(e)+(unknown?' — thử lại cùng yêu cầu.':''))}
  finally{inflight.current=false;setBusy(false)}
 }

 const caseChoices=(items:readonly typeof intakeCases[number][])=>items.map(c=><BusinessChoice key={c.code} title={c.name} description={(namViet2025.cases.find(v=>'NV-'+v[0].toUpperCase()===c.code)?.[6]??c.forms)+(!chooseIntake(c.kind as D['kind'],c.code,catalog.items).type_id?' · Có thể chuẩn bị; quy trình chính thức chưa được kích hoạt.':'')} icon={icons[c.kind as D['kind']]} selected={reference===c.code&&!explicitType} disabled={frozen} onSelect={()=>chooseCase(c)}/>);
 const business=guide?intakeLabel(guide):typed?.name??(category?categoryLabel(category):'Chưa chọn nghiệp vụ');
 return <WizardColumns progress={<DossierProgress business={business} company={scope?.company_name} status={uncertain?'Chưa xác nhận kết quả tạo':busy?'Đang tạo hồ sơ…':'Chưa tạo hồ sơ'} current={0} steps={wizardSteps.map((label,i)=>({label,complete:false,available:false,detail:i===0?guide||typed?'Đã chọn; chờ xác nhận tạo hồ sơ':category?'Chọn trường hợp bên dưới':'Chọn loại hồ sơ':i===1?'Chọn nghiệp vụ để nhập thông tin':i===2?'Lưu thông tin trước khi bổ sung':'Xác nhận thông tin và danh mục trước'}))}/>}>
 <form className="nv-wizard" aria-label="Các bước lập hồ sơ" onSubmit={e=>{e.preventDefault();void save()}}>
 <WizardStep index={0} title={wizardSteps[0]} active actions={<><Button disabled={busy||uncertain} onClick={()=>navigate('/dossiers')}>Quay lại</Button><span className="nv-nv-footer-note">Chọn trường hợp cụ thể để mở phần nhập thông tin.</span><Button type="submit" variant="primary" busy={busy} disabled={import.meta.env.VITE_DEV_READONLY==='true'||busy||loading||(!pending.current&&(catalog.busy||(!guide&&!typed)))||!scope?.can_create_dossier}>{uncertain?'Thử lại':'Tiếp tục lập hồ sơ'} <Icon name="arrowRight"/></Button></>}>
 <div className="nv-business-categories" aria-label="Loại hồ sơ">
 {businessCategories.map(c=><BusinessCategory key={c.kind} title={c.title} icon={c.icon} expanded={category===c.kind} disabled={frozen} onToggle={()=>{if(frozen||inflight.current)return;setCategory(category===c.kind?null:c.kind);setKind(c.kind);setReference('');setExplicitType('')}}>
 {catalog.busy?<Loading label="Đang tải danh mục…"/>:<>
 {c.kind==='PAYMENT'?paymentGroups.map(([title,group])=><ChoiceGroup key={group} title={title}>{caseChoices(intakeCases.filter(item=>item.kind==='PAYMENT'&&intakeGroup(item.code)===group))}</ChoiceGroup>):<ChoiceGroup title={'Trường hợp '+c.title.toLowerCase()}>{caseChoices(intakeCases.filter(item=>item.kind===c.kind))}</ChoiceGroup>}
 {available.some(t=>t.kind===c.kind&&!intakeCases.some(item=>item.code===t.code))&&<ChoiceGroup title="Nghiệp vụ khác">{available.filter(t=>t.kind===c.kind&&!intakeCases.some(item=>item.code===t.code)).map(t=><BusinessChoice key={t.id} title={t.name} description={t.code} icon={icons[t.kind]} selected={explicitType===t.id} disabled={frozen} onSelect={()=>{if(frozen||inflight.current)return;setKind(t.kind);setExplicitType(t.id);setReference('');void save({kind:t.kind,type_id:t.id})}}/>)}</ChoiceGroup>}
 </>}
 </BusinessCategory>)}
 </div>
 {catalog.error&&<Alert tone="warning">Chưa tải được danh mục đang áp dụng. Bạn có thể chuẩn bị hồ sơ; chưa thể xác nhận điều kiện gửi xử lý chính thức.</Alert>}{err&&<Alert tone="danger">{err}</Alert>}
 </WizardStep></form></WizardColumns>;
}

export function DossierDetail({id,review=false,requesterName}:{id:string;review?:boolean;showTabs?:boolean;requesterName?:string}){
 const path='/v1/dossiers/'+encodeURIComponent(id);
 const [d,setD]=useState<D>(),[version,setVersion]=useState<string|null>(null),[err,setErr]=useState(''),[busy,setBusy]=useState(true),[refresh,reload]=useState(0),[op,setOp]=useState<Command>('revise'),[reason,setReason]=useState(''),[uncertain,setUncertain]=useState(false);
 const pending=useRef<{key:string;version:string;op:Command;reason:string}|null>(null),inflight=useRef(false);
 useEffect(()=>{const c=new AbortController();setBusy(true);setErr('');sessionApi<D>(path,{signal:c.signal}).then(r=>{if(!c.signal.aborted){setD(r.data);setVersion(r.version);setOp(r.data.status==='RETURNED'?'reopen':'revise')}}).catch(e=>{if(!c.signal.aborted){setD(undefined);setVersion(null);setErr(message(e))}}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort()},[path,refresh]);
 const allowed:Command[]=d?.status==='RETURNED'?['reopen','cancel']:d&&['DRAFT','NEEDS_INPUT','REVIEWABLE'].includes(d.status)?['revise','cancel']:[];
 const labels={revise:'Tạo phiên bản mới',reopen:'Mở lại',cancel:'Hủy hồ sơ'};
 async function change(){if(!version||!reason.trim()||!allowed.includes(op)||inflight.current)return;inflight.current=true;setBusy(true);setErr('');const p=pending.current??{key:crypto.randomUUID(),version,op,reason:reason.trim()};pending.current=p;try{const r=await sessionApi<D>(path+'/'+p.op,{method:'POST',headers:{'Idempotency-Key':p.key,'If-Finance-Version':p.version},body:JSON.stringify({reason:p.reason,evidence_ids:[]})});setD(r.data);setVersion(r.version);pending.current=null;setUncertain(false);setReason('');reload(v=>v+1)}catch(e){const unknown=!(e instanceof ApiError)||e.status>=500||e.status===429;setUncertain(unknown);if(!unknown)pending.current=null;setErr(message(e)+(unknown?' — thử lại cùng yêu cầu.':''));if(e instanceof ApiError&&e.status===409)setVersion(null)}finally{inflight.current=false;setBusy(false)}}
 const [draftReference,setDraftReference]=useState(new URLSearchParams(location.search).get('reference')??'');
 const [mode,setMode]=useState<'loading'|'draft'|'official'|'error'>('loading');
 const [formBusy,setFormBusy]=useState(false),[docBusy,setDocBusy]=useState(false),[preflightBusy,setPreflightBusy]=useState(false),[draftData,setDraftData]=useState<{values:Record<string,string>;rows:DraftData['rows']}>({values:{},rows:[]});
 const guide=d?findIntakeReference(draftReference,d.kind):undefined;
 const [templateCode,setTemplateCode]=useState<string>();
 const [saveTarget,setSaveTarget]=useState<HTMLDivElement|null>(null);
 const requestedStep=new URLSearchParams(location.search).get('step');
 const [step,setStep]=useState(requestedStep==='review'?3:requestedStep==='documents'?2:1),[visitedReview,setVisitedReview]=useState(requestedStep==='review'),[visitedDocuments,setVisitedDocuments]=useState(requestedStep==='review'||requestedStep==='documents'),[draftInfoSaved,setDraftInfoSaved]=useState(false),[officialForm,setOfficialForm]=useState({ready:false,busy:true}),[checklistSnapshot,setChecklistSnapshot]=useState<{id:string;revision:number;version:number;value:DocumentChecklistSnapshot}>();
 const infoSaved=mode==='official'?officialForm.ready:draftInfoSaved;
 const recordChecklist=useCallback((value:DocumentChecklistSnapshot)=>{if(d)setChecklistSnapshot({id,revision:d.revision,version:d.version,value})},[id,d?.revision,d?.version]);
 const checklist=!busy&&!docBusy&&checklistSnapshot?.id===id&&checklistSnapshot.revision===d?.revision&&checklistSnapshot.version===d?.version?checklistSnapshot.value:undefined;
 const templateKeys=guide?.source_templates.flatMap(t=>t.source_key?[t.source_key]:[])??[];
 const preferredTemplate=guide?.source_templates.find(t=>t.code===templateCode)?.source_key??undefined;
 const toDocuments=(code=draftReference)=>navigate('/dossiers/'+id+'/documents'+(code?'?reference='+encodeURIComponent(code):''));
 const advanceInfo=()=>{setVisitedDocuments(true);setStep(2);reload(v=>v+1)};

 const informationBusy=busy||formBusy||docBusy||(mode==='official'&&officialForm.busy);
 const flowBusy=informationBusy||preflightBusy;
 const requiredDocuments=checklist?.known?checklist.items.filter(x=>x.rule.required&&x.state!=='not_applicable'):[];
 const completedDocuments=requiredDocuments.filter(x=>x.state==='complete').length,incomplete=requiredDocuments.filter(x=>x.state!=='complete');
 const documentsComplete=infoSaved&&!formBusy&&!!checklist?.known&&requiredDocuments.length>0&&incomplete.length===0;
 const documentsSummary=checklist?.known?requiredDocuments.length?completedDocuments+' / '+requiredDocuments.length+' mục bắt buộc đã bổ sung':'Không có mục bắt buộc trong danh mục':'Chưa xác định danh mục chứng từ';
 const resumable=['PROCESSING','REVIEWABLE','READY','EXPORTED','HANDED_OFF','ACCOUNTING_REVIEW','ACCEPTED'].includes(d?.status??'');
 const wizardActive=!review&&(d?.status==='DRAFT'||mode==='official'&&step===3&&resumable);
 const canGoStep=(n:number)=>!flowBusy&&!!d&&(d.status==='DRAFT'?(n<2||infoSaved&&(n===2||n===3&&visitedDocuments&&!!checklist?.known)):n===3&&mode==='official'&&resumable);
 const goStep=(n:number)=>{if(!canGoStep(n))return;setStep(n);if(n>=2)setVisitedDocuments(true);if(n===3)setVisitedReview(true)};
 const progressSteps=wizardSteps.map((label,i)=>({label,available:canGoStep(i),complete:i===0?!!d:i===1?infoSaved:i===2?documentsComplete:d?.status==='ACCEPTED',detail:i===0?'Đã tạo hồ sơ':i===1?infoSaved?'Đã lưu thông tin':formBusy||mode==='loading'?'Đang xác nhận thông tin…':'Chưa xác nhận đã lưu':i===2?!infoSaved?'Lưu thông tin trước khi bổ sung':documentsSummary:d&&d.status!=='DRAFT'?statuses[d.status]:!infoSaved?'Lưu thông tin trước khi kiểm tra':!checklist?.known?'Cần xác định danh mục chứng từ':incomplete.length?'Còn '+incomplete.length+' mục cần hoàn thiện':'Xem điều kiện và kết quả kiểm tra'}));
 useEffect(()=>{
  if(review||!d||!resumable)return;
  const c=new AbortController();setStep(3);setVisitedDocuments(true);setVisitedReview(true);
  sessionApi<unknown>(path+'/revision-form',{signal:c.signal}).then(r=>{if(!c.signal.aborted)setMode(r.data?'official':'draft')}).catch(e=>{if(!c.signal.aborted){setMode('error');setErr(message(e))}});
  return()=>c.abort();
 },[path,d?.revision,d?.status,review,resumable,refresh]);
 const preflightChanged=useCallback((next:D)=>{setD(next);setVersion(null)},[]);
 const extraActions=[["viewer","Bằng chứng"],["fields","Xác minh OCR"],["exports","Xuất hồ sơ"],["reservations","Hạn mức"],["matching","Đối chiếu"],["checklist","Danh mục chứng từ"],["waivers","Ngoại lệ"],["handoffs","Bàn giao"],["payment","Thanh toán"]];
 return <div className="nv-dossier-detail space-y-2">
 {err&&<Alert tone="danger">{err}</Alert>}
 {busy&&!d?<Panel><Loading/></Panel>:d&&<>
 {!wizardActive&&<Panel><Row className="justify-between flex-wrap"><div><h1>{guide?intakeLabel(guide):kinds[d.kind]}</h1><div><CompactCode value={d.code}/></div></div><Row><Badge tone={d.status==='ACCEPTED'?'success':d.status==='RETURNED'?'warning':'neutral'}>{statuses[d.status]}</Badge><Button onClick={()=>navigate(review?'/review':'/dossiers')}>Danh sách hồ sơ</Button></Row></Row></Panel>}
 {wizardActive&&<WizardColumns progress={<DossierProgress business={guide?intakeLabel(guide):categoryLabel(d.kind)} code={d.code} status={statuses[d.status]} current={step} steps={progressSteps} onSelect={goStep} documentNote={!infoSaved?'Lưu thông tin để xác định danh mục chứng từ hiện hành.':checklist?.known?documentsSummary+'. Tệp an toàn vẫn cần đối chiếu nội dung ở bước kiểm tra.':'Số lượng chứng từ chỉ hiển thị khi đã xác nhận danh mục của phiên bản hiện tại.'}/>}><div className="nv-wizard" aria-label="Các bước lập hồ sơ">
 <WizardStep index={0} title={wizardSteps[0]} active={step===0} complete summary={<><span>{guide?intakeLabel(guide):kinds[d.kind]}</span><span>Mã hồ sơ: {d.code}</span></>} disabled={flowBusy||d.status!=='DRAFT'} onOpen={()=>goStep(0)} actionLabel="Xem nghiệp vụ" actions={<><Button disabled={flowBusy} onClick={()=>navigate('/dossiers')}>Về danh sách</Button><span className="nv-nv-footer-note">Tiếp tục với nghiệp vụ của hồ sơ hiện tại.</span><Button variant="primary" disabled={flowBusy} onClick={()=>goStep(1)}>Tiếp tục <Icon name="arrowRight"/></Button></>}>

 <ChoiceGroup title="Nghiệp vụ đã chọn"><BusinessChoice title={guide?intakeLabel(guide):kinds[d.kind]} description={guide?.forms??'Hồ sơ hiện tại'} icon="file" selected disabled={flowBusy} onSelect={()=>goStep(1)}/></ChoiceGroup>
 {guide&&<div className="nv-selected-templates"><strong>Biểu mẫu cần nộp</strong>{guide.source_templates.map(t=><SummaryItem key={t.code}>{t.code}</SummaryItem>)}</div>}
 </WizardStep>
 <WizardStep index={1} title={wizardSteps[1]} active={step===1} visible={step>=1} complete={infoSaved} summary={mode==='draft'?<><span>{draftData.values.requester||'Thông tin đề nghị'}{draftData.values.requested?' · '+draftData.values.requested+' '+(draftData.values.currency??'VND'):''}</span>{draftData.values.purpose&&<span>{draftData.values.purpose}</span>}</>:infoSaved?'Đã lưu thông tin đề nghị':'Thông tin đề nghị'} disabled={flowBusy||d.status!=='DRAFT'} onOpen={()=>goStep(1)} actionLabel="Sửa thông tin" actions={<><Button disabled={flowBusy} onClick={()=>goStep(0)}>Quay lại</Button><span className="nv-nv-footer-note">Thông tin được kiểm tra và lưu trước khi tiếp tục.</span><div ref={setSaveTarget}/>{mode==='official'&&infoSaved&&<Button disabled={flowBusy} variant="primary" onClick={()=>goStep(2)}>Tiếp tục <Icon name="arrowRight"/></Button>}</>}>
 <DraftIntakePanel key={id+':'+d.revision} dossier={d} reference={guide?.code} onReference={setDraftReference} onMode={setMode} disabled={docBusy||busy} onBusy={setFormBusy} onData={setDraftData} requesterName={requesterName} saveTarget={mode==='draft'?saveTarget:undefined} wizard onSavedState={setDraftInfoSaved} onNext={advanceInfo}/>
 {mode==='official'&&<Panel><Row className="justify-between"><h2>Thông tin đề nghị</h2><Button disabled={flowBusy} onClick={()=>reload(v=>v+1)}>Cập nhật hồ sơ</Button></Row><SessionRevisionForm key={id+':'+d.revision} dossierId={id} version={d.version} onState={setOfficialForm} externalDisabled={docBusy||busy} readOnly={d.status!=='DRAFT'} onSaved={advanceInfo} saveTarget={saveTarget}/></Panel>}
 </WizardStep>
 {visitedDocuments&&<WizardStep index={2} title={wizardSteps[2]} active={step===2} visible={step>=2} complete={documentsComplete} summary={checklist?.known?<><span>{documentsSummary}</span>{incomplete.length>0&&<span>Còn {incomplete.length} mục cần bổ sung</span>}</>:'Đang xác định chứng từ…'} disabled={flowBusy||!infoSaved||d.status!=='DRAFT'} onOpen={()=>goStep(2)} actionLabel="Bổ sung chứng từ" actions={<><Button disabled={flowBusy} onClick={()=>goStep(1)}>Quay lại</Button><span className="nv-nv-footer-note">Bổ sung chứng từ theo danh mục.</span><Button variant="primary" disabled={flowBusy||!checklist?.known||!infoSaved} onClick={()=>goStep(3)}>Tiếp tục kiểm tra <Icon name="arrowRight"/></Button></>}>
 <div className="nv-nv-intake nv-wizard-documents"><DocumentPage id={id} embedded caseCode={guide?.code} revision={d.revision} dossierVersion={d.version} official={mode==='official'} disabled={formBusy||busy||(mode==='official'&&officialForm.busy)} onBusy={setDocBusy} onChanged={()=>reload(v=>v+1)} onTemplate={mode==='draft'?setTemplateCode:undefined} onChecklist={recordChecklist}/></div>
 </WizardStep>}
 {visitedReview&&<WizardStep index={3} title={wizardSteps[3]} active={step===3} visible={step>=3} actions={<><Button disabled={flowBusy||d.status!=='DRAFT'} onClick={()=>goStep(2)}>Quay lại</Button><span className="nv-nv-footer-note">Kiểm tra thông tin và xem công việc tiếp theo.</span><Button disabled={flowBusy||!infoSaved} onClick={()=>navigate('/dossiers')}>Lưu và đóng</Button></>}>

 <h2>Thông tin hồ sơ</h2><p><strong>{guide?intakeLabel(guide):kinds[d.kind]}</strong></p>
 {mode==='draft'&&<><dl className="nv-review-fields">{[['Người đề nghị','requester'],['Đơn vị','department'],['Ngày lập','document_date'],['Nội dung','purpose'],['Số tiền','requested'],['Hình thức thanh toán','method']].map(([label,key])=><div key={key}><dt>{label}</dt><dd>{draftData.values[key]||'Chưa nhập'}{key==='requested'&&draftData.values[key]?' '+(draftData.values.currency??'VND'):''}</dd></div>)}</dl>{!infoSaved&&<Alert tone="warning">Thông tin đang chờ lưu hoặc kiểm tra. Quay lại bước nhập thông tin để hoàn tất.</Alert>}</>}
 <h2>Kiểm tra chứng từ</h2>{checklist?.known?<TableFrame><table><thead><tr><th>Chứng từ</th><th>Yêu cầu</th><th>Trạng thái</th></tr></thead><tbody>{checklist.items.map(x=><tr key={x.rule.code}><td>{x.rule.label}</td><td>{x.state==='not_applicable'?'Không áp dụng':x.rule.required?'Bắt buộc':'Tùy chọn'}</td><td><Badge tone={checklistStatus[x.state].tone}>{checklistStatus[x.state].label}</Badge></td></tr>)}</tbody></table></TableFrame>:<Loading label="Đang kiểm tra danh mục chứng từ…"/>}
 {mode==='draft'&&<Alert tone="warning">Hồ sơ đã lưu để tiếp tục chuẩn bị. Quy trình chính thức của nghiệp vụ này chưa được kích hoạt; người quản trị nghiệp vụ cần hoàn thiện cấu hình trước khi hồ sơ có thể chuyển sang xử lý.</Alert>}
 {mode==='official'&&<><VerifiedCalculation key={id+":calc:"+d.version} id={id}/>{(!infoSaved||!checklist?.known||incomplete.length>0)&&<Alert tone="warning">{!infoSaved?'Hoàn tất lưu thông tin trước khi kiểm tra hồ sơ.':!checklist?.known?'Chưa xác định được danh mục chứng từ. Quay lại bước tải chứng từ để cập nhật.':'Bổ sung '+incomplete.length+' mục bắt buộc còn thiếu trước khi kiểm tra hồ sơ.'}</Alert>}<PreflightPage id={id} embedded externalVersion={d.version} onBusy={setPreflightBusy} externalDisabled={informationBusy||d.status==='DRAFT'&&(!infoSaved||!checklist?.known||incomplete.length>0)} onChanged={preflightChanged}/></>}
 </WizardStep>}
 <Dialog title={'Điền mẫu '+(templateCode??'')} size="wide" open={!!templateCode} onClose={()=>setTemplateCode(undefined)} footer={<Button onClick={()=>setTemplateCode(undefined)}>Đóng</Button>}>{!!templateKeys.length&&<OriginalTemplateCheck key={id+':'+d.revision+':'+guide?.code} keys={templateKeys} preferredKey={preferredTemplate} embedded draftData={draftData}/>}</Dialog>
 </div></WizardColumns>}
 {!wizardActive&&<Panel className="space-y-2"><strong>Kiểm tra và xử lý hồ sơ</strong>{!review&&<><TypeRequirements key={id+":req:"+d.version} id={id}/><VerifiedCalculation key={id+":calc:"+d.version} id={id}/></>}<Row className="flex-wrap"><Button onClick={()=>toDocuments()}>Chứng từ</Button><Button onClick={()=>navigate('/dossiers/'+id+'/checks')}>Kiểm tra hồ sơ</Button></Row></Panel>}
 {!wizardActive&&<details className="nv-panel"><summary>Xử lý hồ sơ</summary><div className="space-y-2"><Row className="flex-wrap"><Button disabled={busy||uncertain} onClick={()=>reload(v=>v+1)}>Làm mới</Button>{<Menu label="Thao tác nghiệp vụ khác" items={[["documents","Quản lý chứng từ"],["checks","Kiểm tra hồ sơ"],...extraActions].map(([slug,label])=>({id:slug,label,action:()=>navigate('/dossiers/'+id+'/'+slug+(guide?'?reference='+encodeURIComponent(guide.code):''))}))}/>}</Row>{!review&&allowed.length>0&&<form onSubmit={e=>{e.preventDefault();void change()}}><FormLayout><label>Thao tác<Select disabled={busy||uncertain} value={op} onChange={e=>setOp(e.target.value as Command)}>{allowed.map(x=><option key={x} value={x}>{labels[x]}</option>)}</Select></label><label>Lý do<Input required maxLength={1000} disabled={busy||uncertain} value={reason} onChange={e=>setReason(e.target.value)}/></label></FormLayout><Button type="submit" variant="primary" disabled={busy||!version||!reason.trim()||!allowed.includes(op)}>{uncertain?'Thử lại':labels[op]}</Button></form>}</div></details>}
 </>}
 </div>;
}
export function LiveDashboard(){const {page,err,busy,reload}=usePage<components['schemas']['Metric']>('/v1/dashboard?limit=50');return <Panel ><Row ><Button type="submit" variant="primary" onClick={()=>navigate('/dossiers/new')}>＋ Tạo hồ sơ</Button><Button type="submit" disabled={busy} onClick={reload}><Icon name="refresh"/>Làm mới</Button></Row>{err&&<p role="alert">{err}</p>}{busy?<p role="status">Đang tải số liệu…</p>:page&&<TableFrame ><table><thead><tr><th>Chỉ tiêu</th><th>Giá trị</th><th>Đơn vị</th><th>Cập nhật</th></tr></thead><tbody>{page.items.map(m=><tr key={m.name}><td>{m.name}</td><td>{m.value}</td><td>{m.unit}</td><td>{new Date(m.as_of).toLocaleString('vi-VN')}</td></tr>)}{!page.items.length&&<tr><td colSpan={4}>Không có chỉ tiêu trong phạm vi quyền.</td></tr>}</tbody></table></TableFrame>}</Panel>}
