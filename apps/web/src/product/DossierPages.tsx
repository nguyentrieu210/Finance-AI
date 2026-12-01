import {Dialog,Badge,Alert,Loading,Icon,DashboardHero,WizardStep,WizardColumns} from '../ui-kit';
import {Panel,Row,TableFrame} from '../ui-kit';
import {CompactCode,Select,Input,Button,DataGrid,FormLayout,Pagination,NavLink,Menu} from '../ui-kit';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {components} from '../generated/api';
import {sessionApi,query,message,ApiError} from './sessionApi';
import {SessionRevisionForm} from './SessionRevisionForm';
import {OriginalTemplateCheck} from './OriginalTemplateCheck';
import {DraftIntakePanel} from './DraftIntakePanel';
import {DocumentPage,type DocumentChecklistSnapshot} from './DocumentPage';
import type {DraftData} from './draft-intake-document';
import {intakeLabel,findIntakeReference,detailPath} from './draft-intake';
import {checklistStatus} from './document-checklist';
import {TypeRequirements,VerifiedCalculation} from './DossierWorkspace';
import {PreflightPage} from './PreflightPage';
import {navigateWithGuard,replaceDossierLocation} from './useUnsavedChanges';
import {useDossierBusinessPicker,categoryLabel} from './DossierBusinessPicker';
import {DossierProgress} from './DossierProgress';
import type {ConfirmedIntake} from './document-intake';
import {useUnsavedChanges} from './useUnsavedChanges';
type D=components['schemas']['Dossier'];
type Page<T>={items:T[];next_cursor?:string};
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
export function DossierDetail({id:routeId,review=false,requesterName,initialKind='',routeKey}:{id:string;review?:boolean;showTabs?:boolean;requesterName?:string;initialKind?:string;routeKey?:string}){
 const [created,setCreated]=useState<{dossier:D;reference?:string}>();
 const [intake,setIntake]=useState<{id:string;source:ConfirmedIntake;received:boolean}>();
 const id=created?.dossier.id??routeId;
 const activeIntake=intake?.id===id?intake:undefined;
 useUnsavedChanges(!!activeIntake&&!activeIntake.received,'Tệp gốc chưa được tải vào hồ sơ. Rời màn hình sẽ bỏ tệp đang giữ; bạn có muốn rời đi?');
 const intakeReceived=useCallback(()=>setIntake(old=>old?.id===id&&!old.received?{...old,received:true}:old),[id]);
 const discardIntake=useCallback(()=>setIntake(old=>old?.id===id?undefined:old),[id]);
 const [currentConfirmed,setCurrentConfirmed]=useState(false);
 const path='/v1/dossiers/'+encodeURIComponent(id);
 const [d,setD]=useState<D>(),[version,setVersion]=useState<string|null>(null),[err,setErr]=useState(''),[busy,setBusy]=useState(!!id),[refresh,reload]=useState(0),[op,setOp]=useState<Command>('revise'),[reason,setReason]=useState(''),[uncertain,setUncertain]=useState(false);
 const pending=useRef<{key:string;version:string;op:Command;reason:string}|null>(null),inflight=useRef(false);
 useEffect(()=>{if(!id)return;const c=new AbortController();setBusy(true);setErr('');sessionApi<D>(path,{signal:c.signal}).then(r=>{if(!c.signal.aborted){setD(r.data);setVersion(r.version);setCurrentConfirmed(true);setOp(r.data.status==='RETURNED'?'reopen':'revise')}}).catch(e=>{if(!c.signal.aborted){if(e instanceof ApiError&&[401,403,404].includes(e.status))setD(undefined);setVersion(null);setCurrentConfirmed(false);setErr(message(e))}}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>c.abort()},[path,refresh]);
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
 const [step,setStep]=useState(!id?0:requestedStep==='review'?3:requestedStep==='documents'?2:1),[visitedReview,setVisitedReview]=useState(requestedStep==='review'),[visitedDocuments,setVisitedDocuments]=useState(requestedStep==='review'||requestedStep==='documents'),[draftInfoSaved,setDraftInfoSaved]=useState(false),[officialForm,setOfficialForm]=useState({ready:false,busy:true}),[checklistSnapshot,setChecklistSnapshot]=useState<{id:string;revision:number;version:number;value:DocumentChecklistSnapshot}>();
 const [stepCollapsed,setStepCollapsed]=useState(false);
 const selectStep=(n:number)=>{setStep(n);setStepCollapsed(false)};
 const infoSaved=mode==='official'?officialForm.ready:draftInfoSaved;
 const recordChecklist=useCallback((value:DocumentChecklistSnapshot)=>{if(d)setChecklistSnapshot({id,revision:d.revision,version:d.version,value})},[id,d?.revision,d?.version]);
 const checklist=!busy&&!docBusy&&checklistSnapshot?.id===id&&checklistSnapshot.revision===d?.revision&&checklistSnapshot.version===d?.version?checklistSnapshot.value:undefined;
 const templateKeys=guide?.source_templates.flatMap(t=>t.source_key?[t.source_key]:[])??[];
 const preferredTemplate=guide?.source_templates.find(t=>t.code===templateCode)?.source_key??undefined;
 const toDocuments=(code=draftReference)=>navigate('/dossiers/'+id+'/documents'+(code?'?reference='+encodeURIComponent(code):''));
 const advanceInfo=()=>{setVisitedDocuments(true);selectStep(2);reload(v=>v+1)};

 const informationBusy=busy||!!id&&!currentConfirmed||formBusy||docBusy||(mode==='official'&&officialForm.busy);
 const acceptCreation=(next:D,reference?:string,source?:ConfirmedIntake)=>{
  setIntake(source?{id:next.id,source,received:false}:undefined);
  setCreated({dossier:next,reference});setD(next);setVersion(null);setCurrentConfirmed(false);setErr('');setBusy(true);
  setDraftReference(reference??'');setMode('loading');setFormBusy(false);setDocBusy(false);setPreflightBusy(false);
  setDraftData({values:{},rows:[]});setDraftInfoSaved(false);setOfficialForm({ready:false,busy:true});
  setChecklistSnapshot(undefined);setTemplateCode(undefined);selectStep(1);setVisitedDocuments(false);setVisitedReview(false);
 };
 const picker=useDossierBusinessPicker({initial:initialKind,current:d,currentReference:draftReference,blocked:informationBusy||preflightBusy,enabled:!review,onCreated:acceptCreation,onResume:()=>goStep(1),onLeave:()=>navigate('/dossiers')});
 const flowBusy=informationBusy||preflightBusy||picker.busy;
 useEffect(()=>{
  if(created)replaceDossierLocation(detailPath(created.dossier.id,created.reference),routeKey??location.pathname+location.search);
 },[created,routeKey]);
 const requiredDocuments=checklist?.known?checklist.items.filter(x=>x.rule.required&&x.state!=='not_applicable'):[];
 const completedDocuments=requiredDocuments.filter(x=>x.state==='complete').length,incomplete=requiredDocuments.filter(x=>x.state!=='complete');
 const documentsComplete=infoSaved&&!formBusy&&!!checklist?.known&&requiredDocuments.length>0&&incomplete.length===0;
 const documentsSummary=checklist?.known?requiredDocuments.length?completedDocuments+' / '+requiredDocuments.length+' mục bắt buộc đã bổ sung':'Không có mục bắt buộc trong danh mục':'Chưa xác định danh mục chứng từ';
 const resumable=['PROCESSING','REVIEWABLE','READY','EXPORTED','HANDED_OFF','ACCOUNTING_REVIEW','ACCEPTED'].includes(d?.status??'');
 const wizardActive=!review&&(!id||d?.status==='DRAFT'||mode==='official'&&step===3&&resumable);
 const canGoStep=(n:number)=>{
  if(flowBusy||n<0||n>=wizardSteps.length)return false;
  if(!d)return n===0;
  if(d.status==='DRAFT')return n<2||infoSaved&&(n===2||n===3&&visitedDocuments&&!!checklist?.known);
  return n===3&&mode==='official'&&resumable;
 };
 const goStep=(n:number)=>{if(!canGoStep(n))return;selectStep(n);if(n>=2)setVisitedDocuments(true);if(n===3)setVisitedReview(true)};
 const toggleStep=(n:number)=>{if(n===step){setStepCollapsed(old=>!old);return}goStep(n)};
 const progressSteps=wizardSteps.map((label,i)=>({label,available:canGoStep(i),complete:i===0?!!d:i===1?infoSaved:i===2?documentsComplete:d?.status==='ACCEPTED',detail:i===0?d?'Đã tạo hồ sơ':picker.detail:i===1?!d?'Chọn nghiệp vụ để nhập thông tin':infoSaved?'Đã lưu thông tin':formBusy||mode==='loading'?'Đang xác nhận thông tin…':'Chưa xác nhận đã lưu':i===2?!infoSaved?'Lưu thông tin trước khi bổ sung':documentsSummary:d&&d.status!=='DRAFT'?statuses[d.status]:!infoSaved?'Lưu thông tin trước khi kiểm tra':!checklist?.known?'Cần xác định danh mục chứng từ':incomplete.length?'Còn '+incomplete.length+' mục cần hoàn thiện':'Xem điều kiện và kết quả kiểm tra'}));
 useEffect(()=>{
  if(review||!d||!resumable)return;
  const c=new AbortController();selectStep(3);setVisitedDocuments(true);setVisitedReview(true);
  sessionApi<unknown>(path+'/revision-form',{signal:c.signal}).then(r=>{if(!c.signal.aborted)setMode(r.data?'official':'draft')}).catch(e=>{if(!c.signal.aborted){setMode('error');setErr(message(e))}});
  return()=>c.abort();
 },[path,d?.revision,d?.status,review,resumable,refresh]);
 const preflightChanged=useCallback((next:D)=>{setD(next);setVersion(null)},[]);
 const extraActions=[["viewer","Bằng chứng"],["fields","Xác minh OCR"],["exports","Xuất hồ sơ"],["reservations","Hạn mức"],["matching","Đối chiếu"],["checklist","Danh mục chứng từ"],["waivers","Ngoại lệ"],["handoffs","Bàn giao"],["payment","Thanh toán"]];
 return <div className="nv-dossier-detail space-y-2">
 {err&&<Alert tone="danger"><span>{err}</span>{!!id&&<Button disabled={busy} onClick={()=>reload(v=>v+1)}>Thử tải lại hồ sơ</Button>}</Alert>}
 {busy&&!d&&!!id&&<Panel><Loading/></Panel>}
 {!wizardActive&&d&&<Panel><Row className="justify-between flex-wrap"><div><h1>{guide?intakeLabel(guide):kinds[d.kind]}</h1><div><CompactCode value={d.code}/></div></div><Row><Badge tone={d.status==='ACCEPTED'?'success':d.status==='RETURNED'?'warning':'neutral'}>{statuses[d.status]}</Badge><Button onClick={()=>navigate(review?'/review':'/dossiers')}>Danh sách hồ sơ</Button></Row></Row></Panel>}
 {wizardActive&&<><div className="nv-dossier-guide"><DashboardHero title="Hướng dẫn tạo hồ sơ" icon="file" subtitle="Tải tài liệu để nhận diện hoặc chọn nghiệp vụ thủ công, nhập và lưu thông tin, bổ sung chứng từ, sau đó kiểm tra hồ sơ. Bấm tiêu đề mỗi bước để mở hoặc thu gọn; theo dõi kết quả tại cột tiến độ."/></div><WizardColumns transitionKey={id+':'+step+':'+stepCollapsed} ready={!flowBusy&&(mode!=='loading'||!id)} progress={<DossierProgress business={d?guide?intakeLabel(guide):categoryLabel(d.kind):picker.business} company={!d?picker.company:undefined} code={d?.code} status={picker.busy?picker.status:d?!currentConfirmed?'Chưa xác nhận dữ liệu hiện tại':statuses[d.status]:picker.status} current={step} steps={progressSteps} onSelect={goStep} intakeNote={activeIntake?(activeIntake.received?'Đã tiếp nhận tệp gốc; theo dõi kết quả kiểm tra ở chứng từ':activeIntake.source.state==='needs_ocr'?'Tệp đang giữ · cần OCR/đối chiếu':'Đã đọc trước '+activeIntake.source.candidates.length+' trường · tệp gốc chưa tải'):picker.intakeStatus} documentNote={!infoSaved?'Lưu thông tin để xác định danh mục chứng từ hiện hành.':checklist?.known?documentsSummary+'. Tệp an toàn vẫn cần đối chiếu nội dung ở bước kiểm tra.':'Số lượng chứng từ chỉ hiển thị khi đã xác nhận danh mục của phiên bản hiện tại.'}/>}><div className="nv-wizard" aria-label="Các bước lập hồ sơ">
 <WizardStep index={0} title={wizardSteps[0]} active={step===0} expanded={step===0&&!stepCollapsed} complete={!!d} summary={d?<><span className="nv-wizard-selected-business">{guide?intakeLabel(guide):kinds[d.kind]}</span><span className="nv-wizard-dossier-code">Mã hồ sơ: <CompactCode value={d.code}/></span></>:undefined} disabled={flowBusy||!!d&&d.status!=='DRAFT'} onToggle={()=>toggleStep(0)} headerAction={d&&step!==0?<Button className="nv-wizard-reselect" disabled={flowBusy||d.status!=='DRAFT'} onClick={()=>goStep(0)}>Chọn lại</Button>:undefined} actions={picker.actions}>
 {picker.body}
 </WizardStep>
 <WizardStep index={1} title={wizardSteps[1]} active={step===1} expanded={step===1&&!stepCollapsed} started={!!d} complete={infoSaved} summary={!d?progressSteps[1].detail:mode==='draft'?<><span>{draftData.values.requester||'Thông tin đề nghị'}{draftData.values.requested?' · '+draftData.values.requested+' '+(draftData.values.currency??'VND'):''}</span>{draftData.values.purpose&&<span>{draftData.values.purpose}</span>}</>:infoSaved?'Đã lưu thông tin đề nghị':'Thông tin đề nghị'} disabled={!canGoStep(1)} onToggle={()=>toggleStep(1)} actions={d&&<><Button disabled={flowBusy} onClick={()=>goStep(0)}>Quay lại</Button><span className="nv-nv-footer-note">Thông tin được kiểm tra và lưu trước khi tiếp tục.</span><div ref={setSaveTarget}/>{mode==='official'&&infoSaved&&<Button disabled={flowBusy} variant="primary" onClick={()=>goStep(2)}>Tiếp tục <Icon name="arrowRight"/></Button>}</>}>
 {d&&<><DraftIntakePanel key={id+':'+d.revision} dossier={d} reference={guide?.code} onReference={setDraftReference} onMode={setMode} disabled={docBusy||busy||!currentConfirmed||picker.busy} onBusy={setFormBusy} onData={setDraftData} requesterName={requesterName} intakeSource={activeIntake?.source} saveTarget={mode==='draft'?saveTarget:undefined} wizard onSavedState={setDraftInfoSaved} onNext={advanceInfo}/>
 {mode==='official'&&<Panel><Row className="justify-between"><h2>Thông tin đề nghị</h2><Button disabled={flowBusy} onClick={()=>reload(v=>v+1)}>Cập nhật hồ sơ</Button></Row><SessionRevisionForm key={id+':'+d.revision} dossierId={id} version={d.version} onState={setOfficialForm} externalDisabled={docBusy||busy||!currentConfirmed||picker.busy} readOnly={d.status!=='DRAFT'} onSaved={advanceInfo} intakeSource={activeIntake?.source} saveTarget={saveTarget}/></Panel>}</>}
 </WizardStep>
 <WizardStep index={2} title={wizardSteps[2]} active={step===2} expanded={step===2&&!stepCollapsed} started={visitedDocuments} complete={documentsComplete} summary={checklist?.known?<><span>{documentsSummary}</span>{incomplete.length>0&&<span>Còn {incomplete.length} mục cần bổ sung</span>}</>:progressSteps[2].detail} disabled={!canGoStep(2)} onToggle={()=>toggleStep(2)} actions={d&&visitedDocuments&&<><Button disabled={flowBusy} onClick={()=>goStep(1)}>Quay lại</Button><span className="nv-nv-footer-note">Bổ sung chứng từ theo danh mục.</span><Button variant="primary" disabled={flowBusy||!checklist?.known||!infoSaved} onClick={()=>goStep(3)}>Tiếp tục kiểm tra <Icon name="arrowRight"/></Button></>}>
 {d&&visitedDocuments&&<div className="nv-nv-intake nv-wizard-documents"><DocumentPage id={id} embedded caseCode={guide?.code} revision={d.revision} dossierVersion={d.version} official={mode==='official'} disabled={formBusy||busy||!currentConfirmed||picker.busy||(mode==='official'&&officialForm.busy)} onBusy={setDocBusy} onChanged={()=>reload(v=>v+1)} onTemplate={mode==='draft'?setTemplateCode:undefined} onChecklist={recordChecklist} intakeSource={activeIntake?.source} intakeReceived={activeIntake?.received} onIntakeReceived={intakeReceived} onDiscardIntake={discardIntake}/></div>}
 </WizardStep>
 <WizardStep index={3} title={wizardSteps[3]} active={step===3} expanded={step===3&&!stepCollapsed} started={visitedReview} complete={progressSteps[3].complete} summary={progressSteps[3].detail} disabled={!canGoStep(3)} onToggle={()=>toggleStep(3)} actions={d&&visitedReview&&<><Button disabled={flowBusy||d.status!=='DRAFT'} onClick={()=>goStep(2)}>Quay lại</Button><span className="nv-nv-footer-note">Kiểm tra thông tin và xem công việc tiếp theo.</span><Button disabled={flowBusy||!infoSaved} onClick={()=>navigate('/dossiers')}>Lưu và đóng</Button></>}>

 {d&&visitedReview&&<>{activeIntake&&<Alert tone={activeIntake.received?'info':'warning'}>{activeIntake.received?'Tệp gốc đã được tiếp nhận. Cần đối chiếu các giá trị đề xuất với chứng từ và kết quả kiểm tra.':'Tệp gốc từ bước 1 chưa được tải vào hồ sơ. Quay lại bước 3 để bổ sung; kết quả đọc trước không phải xác minh chứng từ.'}</Alert>}<h2>Thông tin hồ sơ</h2><p><strong>{guide?intakeLabel(guide):kinds[d.kind]}</strong></p>
 {mode==='draft'&&<><dl className="nv-review-fields">{[['Người đề nghị','requester'],['Đơn vị','department'],['Ngày lập','document_date'],['Nội dung','purpose'],['Số tiền','requested'],['Hình thức thanh toán','method']].map(([label,key])=><div key={key}><dt>{label}</dt><dd>{draftData.values[key]||'Chưa nhập'}{key==='requested'&&draftData.values[key]?' '+(draftData.values.currency??'VND'):''}</dd></div>)}</dl>{!infoSaved&&<Alert tone="warning">Thông tin đang chờ lưu hoặc kiểm tra. Quay lại bước nhập thông tin để hoàn tất.</Alert>}</>}
 <h2>Kiểm tra chứng từ</h2>{checklist?.known?<TableFrame><table><thead><tr><th>Chứng từ</th><th>Yêu cầu</th><th>Trạng thái</th></tr></thead><tbody>{checklist.items.map(x=><tr key={x.rule.code}><td>{x.rule.label}</td><td>{x.state==='not_applicable'?'Không áp dụng':x.rule.required?'Bắt buộc':'Tùy chọn'}</td><td><Badge tone={checklistStatus[x.state].tone}>{checklistStatus[x.state].label}</Badge></td></tr>)}</tbody></table></TableFrame>:<Loading label="Đang kiểm tra danh mục chứng từ…"/>}
 {mode==='draft'&&<Alert tone="warning">Hồ sơ đã lưu để tiếp tục chuẩn bị. Quy trình chính thức của nghiệp vụ này chưa được kích hoạt; người quản trị nghiệp vụ cần hoàn thiện cấu hình trước khi hồ sơ có thể chuyển sang xử lý.</Alert>}
 {mode==='official'&&<><VerifiedCalculation key={id+":calc:"+d.version} id={id}/>{(!infoSaved||!checklist?.known||incomplete.length>0)&&<Alert tone="warning">{!infoSaved?'Hoàn tất lưu thông tin trước khi kiểm tra hồ sơ.':!checklist?.known?'Chưa xác định được danh mục chứng từ. Quay lại bước tải chứng từ để cập nhật.':'Bổ sung '+incomplete.length+' mục bắt buộc còn thiếu trước khi kiểm tra hồ sơ.'}</Alert>}<PreflightPage id={id} embedded externalVersion={d.version} onBusy={setPreflightBusy} externalDisabled={informationBusy||d.status==='DRAFT'&&(!infoSaved||!checklist?.known||incomplete.length>0)} onChanged={preflightChanged}/></>}</>}
 </WizardStep>
 {d&&<>
 <Dialog title={'Điền mẫu '+(templateCode??'')} size="wide" open={!!templateCode} onClose={()=>setTemplateCode(undefined)} footer={<Button onClick={()=>setTemplateCode(undefined)}>Đóng</Button>}>{!!templateKeys.length&&<OriginalTemplateCheck key={id+':'+d.revision+':'+guide?.code} keys={templateKeys} preferredKey={preferredTemplate} embedded draftData={draftData}/>}</Dialog>
 </>}
 </div></WizardColumns></>}
 {!wizardActive&&d&&<><Panel className="space-y-2"><strong>Kiểm tra và xử lý hồ sơ</strong>{!review&&<><TypeRequirements key={id+":req:"+d.version} id={id}/><VerifiedCalculation key={id+":calc:"+d.version} id={id}/></>}<Row className="flex-wrap"><Button onClick={()=>toDocuments()}>Chứng từ</Button><Button onClick={()=>navigate('/dossiers/'+id+'/checks')}>Kiểm tra hồ sơ</Button></Row></Panel>
 <details className="nv-panel"><summary>Xử lý hồ sơ</summary><div className="space-y-2"><Row className="flex-wrap"><Button disabled={busy||uncertain} onClick={()=>reload(v=>v+1)}>Làm mới</Button>{<Menu label="Thao tác nghiệp vụ khác" items={[["documents","Quản lý chứng từ"],["checks","Kiểm tra hồ sơ"],...extraActions].map(([slug,label])=>({id:slug,label,action:()=>navigate('/dossiers/'+id+'/'+slug+(guide?'?reference='+encodeURIComponent(guide.code):''))}))}/>}</Row>{!review&&allowed.length>0&&<form onSubmit={e=>{e.preventDefault();void change()}}><FormLayout><label>Thao tác<Select disabled={busy||uncertain} value={op} onChange={e=>setOp(e.target.value as Command)}>{allowed.map(x=><option key={x} value={x}>{labels[x]}</option>)}</Select></label><label>Lý do<Input required maxLength={1000} disabled={busy||uncertain} value={reason} onChange={e=>setReason(e.target.value)}/></label></FormLayout><Button type="submit" variant="primary" disabled={busy||!version||!reason.trim()||!allowed.includes(op)}>{uncertain?'Thử lại':labels[op]}</Button></form>}</div></details></>}
 </div>;
}
export function LiveDashboard(){const {page,err,busy,reload}=usePage<components['schemas']['Metric']>('/v1/dashboard?limit=50');return <Panel ><Row ><Button type="submit" variant="primary" onClick={()=>navigate('/dossiers/new')}>＋ Tạo hồ sơ</Button><Button type="submit" disabled={busy} onClick={reload}><Icon name="refresh"/>Làm mới</Button></Row>{err&&<p role="alert">{err}</p>}{busy?<p role="status">Đang tải số liệu…</p>:page&&<TableFrame ><table><thead><tr><th>Chỉ tiêu</th><th>Giá trị</th><th>Đơn vị</th><th>Cập nhật</th></tr></thead><tbody>{page.items.map(m=><tr key={m.name}><td>{m.name}</td><td>{m.value}</td><td>{m.unit}</td><td>{new Date(m.as_of).toLocaleString('vi-VN')}</td></tr>)}{!page.items.length&&<tr><td colSpan={4}>Không có chỉ tiêu trong phạm vi quyền.</td></tr>}</tbody></table></TableFrame>}</Panel>}
