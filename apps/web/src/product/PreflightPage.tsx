import {Alert,Badge,Button,Input,Loading,Panel,Row,TableFrame} from '../ui-kit';
import {useEffect,useRef,useState} from 'react';
import type {components,operations} from '../generated/api';
import {sessionApi,message,query} from './sessionApi';
import {useFinanceCommand} from './useFinanceCommand';
import {useUnsavedChanges} from './useUnsavedChanges';
import {navigate} from './DossierPages';
import {SessionEvidenceViewer} from './SessionEvidenceViewer';

type S=components['schemas'];
type Run=operations['getCurrentCheckRun']['responses'][200]['content']['application/json'];
type Pin=operations['getRevisionForm']['responses'][200]['content']['application/json'];
type Props={id:string;embedded?:boolean;externalDisabled?:boolean;externalVersion?:number;onBusy?:(busy:boolean)=>void;onChanged?:(dossier:S['Dossier'])=>void};
type Operation='check'|'ready'|'acknowledge';
const outcomeLabels:Record<S['CheckResult']['outcome'],string>={PASS:'Đạt',FAIL:'Cần xử lý',UNKNOWN:'Chưa đủ căn cứ',ERROR:'Chưa kiểm tra được',NOT_APPLICABLE:'Không áp dụng'};
const severityLabels:Record<S['CheckResult']['severity'],string>={BLOCK:'Bắt buộc',WARNING:'Cảnh báo',INFO:'Thông tin'};
const jobLabels:Record<S['Job']['state'],string>={QUEUED:'Đang chờ kiểm tra',RUNNING:'Đang kiểm tra',SUCCEEDED:'Đã kiểm tra xong',FAILED:'Kiểm tra chưa thành công',DEAD_LETTER:'Cần hỗ trợ xử lý',STALE:'Hồ sơ đã thay đổi'};
const pendingJob=(job:S['Job']|undefined)=>job?.state==='QUEUED'||job?.state==='RUNNING';
const sealedStates=new Set<S['Dossier']['status']>(['READY','EXPORTED','HANDED_OFF','ACCOUNTING_REVIEW','ACCEPTED']);
const sameRun=(a:Run,b:Run)=>a?.id===b?.id&&a?.dossier_version===b?.dossier_version&&a?.blocked===b?.blocked&&a?.policy_id===b?.policy_id;

/** Each command keeps the existing server authorization, version fence and idempotent retry. */
export function PreflightPage({id,embedded=false,externalDisabled=false,externalVersion,onBusy,onChanged}:Props){
 const base='/v1/dossiers/'+encodeURIComponent(id),cmd=useFinanceCommand();
 useUnsavedChanges(cmd.busy||cmd.uncertain,'Yêu cầu xử lý đang chờ xác nhận. Nếu rời màn hình, bạn cần kiểm tra lại trạng thái hồ sơ trước khi thao tác tiếp. Bạn có muốn rời đi?');
 useEffect(()=>{onBusy?.(cmd.busy||cmd.uncertain);return()=>onBusy?.(false)},[cmd.busy,cmd.uncertain,onBusy]);
 const [dossier,setDossier]=useState<S['Dossier']>(),[version,setVersion]=useState<string|null>(null),[pin,setPin]=useState<Pin>(null),[run,setRun]=useState<Run>(null);
 const [rows,setRows]=useState<S['CheckResult'][]>([]),[cursor,setCursor]=useState(''),[next,setNext]=useState(''),[job,setJob]=useState<S['Job']>();
 const [error,setError]=useState(''),[loading,setLoading]=useState(true),[refresh,setRefresh]=useState(0),[warning,setWarning]=useState<S['CheckResult']>(),[reason,setReason]=useState(''),[evidence,setEvidence]=useState<string>();
 const [retry,setRetry]=useState<()=>Promise<void>>(),[notice,setNotice]=useState(''),[pollPaused,setPollPaused]=useState(false),[pollGeneration,setPollGeneration]=useState(0);
 const [acknowledged,setAcknowledged]=useState<string[]>([]);
 const mounted=useRef(true),currentBase=useRef(base),changed=useRef(onChanged),lastNotified=useRef<string|undefined>(undefined),lastRun=useRef<string|undefined>(undefined);
 currentBase.current=base;changed.current=onChanged;
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 useEffect(()=>{setJob(undefined);setCursor('');setWarning(undefined);setReason('');setEvidence(undefined);setRetry(undefined);setNotice('');setAcknowledged([]);setPollPaused(false);lastRun.current=undefined;lastNotified.current=undefined},[base]);
 useEffect(()=>{
  // Preserve the exact unresolved command while a parent refresh changes its version.
  // Reconcile reads only after the command has a definite outcome.
  if(cmd.busy||cmd.uncertain)return;
  const c=new AbortController();setLoading(true);setError('');setVersion(null);setRows([]);setRun(null);setPin(null);setDossier(undefined);setNext('');
  async function load(){
   const d=await sessionApi<S['Dossier']>(base,{signal:c.signal});
   if(d.data.id!==id)throw Error('Không đọc được đúng hồ sơ. Vui lòng cập nhật lại.');
   const [p,r]=await Promise.all([sessionApi<Pin>(base+'/revision-form',{signal:c.signal}),sessionApi<Run>(base+'/check-run',{signal:c.signal})]);
   const l=await sessionApi<{items:S['CheckResult'][];next_cursor?:string}>(query(base+'/checks',{limit:'50',cursor}),{signal:c.signal});
   const [latest,latestRun]=await Promise.all([sessionApi<S['Dossier']>(base,{signal:c.signal}),sessionApi<Run>(base+'/check-run',{signal:c.signal})]);
   if(latest.data.id!==id||latest.data.version!==d.data.version||latest.data.status!==d.data.status||!sameRun(r.data,latestRun.data))throw Error('Hồ sơ vừa được cập nhật. Bấm “Cập nhật” để đọc kết quả mới nhất.');
   if(!Array.isArray(l.data.items)||l.data.items.some(row=>!Object.hasOwn(outcomeLabels,row.outcome)||!Object.hasOwn(severityLabels,row.severity)||!Array.isArray(row.evidence_ids)))throw Error('Chưa đọc được đầy đủ kết quả kiểm tra. Vui lòng cập nhật lại.');
   if(c.signal.aborted)return;
   setDossier(latest.data);setVersion(latest.version);setPin(p.data);setRun(r.data);setRows(l.data.items);setNext(l.data.next_cursor??'');
   if(lastRun.current!==r.data?.id){setAcknowledged([]);setWarning(undefined);setReason('');lastRun.current=r.data?.id}
   const signature=latest.data.id+':'+latest.data.version+':'+latest.data.status;
   const previous=lastNotified.current;lastNotified.current=signature;
   if(previous&&previous!==signature)changed.current?.(latest.data);
  }
  void load().catch(e=>{if(!c.signal.aborted)setError(message(e))}).finally(()=>{if(!c.signal.aborted)setLoading(false)});
  return()=>c.abort();
 },[base,id,cursor,refresh,externalVersion,cmd.busy,cmd.uncertain]);
 const jobId=job?.id,jobPending=pendingJob(job);
 useEffect(()=>{
  if(!jobId||!jobPending)return;
  const c=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined,attempts=0;
  setPollPaused(false);
  async function poll(){
   try{
    const r=await sessionApi<S['Job']>('/v1/jobs/'+encodeURIComponent(jobId!),{signal:c.signal});
    if(r.data.id!==jobId||!Object.hasOwn(jobLabels,r.data.state))throw Error('Chưa đọc được tiến độ kiểm tra.');
    if(c.signal.aborted)return;
    setJob(r.data);attempts++;
    if(!pendingJob(r.data)){setCursor('');setRefresh(v=>v+1);return}
    if(attempts>=30){setPollPaused(true);return}
    timer=setTimeout(()=>void poll(),2000);
   }catch(e){if(!c.signal.aborted){setError(message(e));setPollPaused(true)}}
  }
  timer=setTimeout(()=>void poll(),1000);
  return()=>{c.abort();if(timer)clearTimeout(timer)};
 },[base,jobId,jobPending,pollGeneration]);
 const busy=loading||cmd.busy,frozen=busy||cmd.uncertain,mutationsDisabled=frozen||externalDisabled||jobPending;
 const currentRun=!!dossier&&!!run&&run.dossier_version===dossier.version&&run.policy_id===pin?.policy_id&&pin?.policy_current===true;
 const canRun=dossier?.status==='DRAFT'&&pin?.policy_current===true&&!!version;
 const canReady=dossier?.status==='REVIEWABLE'&&currentRun&&run?.blocked===false&&!!version;
 const mayAcknowledge=!!dossier&&['DRAFT','NEEDS_INPUT','REVIEWABLE'].includes(dossier.status)&&currentRun&&!!version;
 const reference=new URLSearchParams(location.search).get('reference'),suffix=reference?'?reference='+encodeURIComponent(reference):'';
 function reload(){setRefresh(v=>v+1);if(jobPending){setPollPaused(false);setPollGeneration(v=>v+1)}}
 function execute(operation:Operation,path:string,body:unknown){
  if(!version||mutationsDisabled)return;
  const expected=version,target=base,resultId=warning?.id;
  const send=async()=>{
   const result=await cmd.send<unknown>(path,body,expected);
   if(!result||!mounted.current||currentBase.current!==target)return;
   setWarning(undefined);setReason('');setCursor('');
   if(operation==='check'){
    const value=result.data as S['Job'];
    if(!value||typeof value.id!=='string'||!Object.hasOwn(jobLabels,value.state)){setError('Đã nhận phản hồi nhưng chưa đọc được tiến độ. Vui lòng cập nhật hồ sơ.');setRefresh(v=>v+1);return}
    setJob(value);setNotice('Đã bắt đầu kiểm tra. Kết quả sẽ cập nhật tại đây.');
   }else if(operation==='ready'){
    const value=result.data as S['Dossier'];
    if(!value||value.id!==id||value.status!=='READY'){setError('Cần cập nhật để xác nhận trạng thái hồ sơ.');setRefresh(v=>v+1);return}
    setDossier(value);setVersion(result.version);setNotice('Hồ sơ đã sẵn sàng. Bước tiếp theo là tạo gói hồ sơ để bàn giao.');
    const signature=value.id+':'+value.version+':'+value.status;
    if(lastNotified.current!==signature){lastNotified.current=signature;changed.current?.(value)}
   }else{
    const value=result.data as S['CheckResult'];
    if(!value||value.id!==resultId){setError('Cần cập nhật để xác nhận cảnh báo đã được ghi nhận.');setRefresh(v=>v+1);return}
    setAcknowledged(v=>resultId?[...new Set([...v,resultId])]:v);setNotice('Đã ghi nhận việc đọc cảnh báo. Kết quả kiểm tra được giữ nguyên.');
   }
   setRefresh(v=>v+1);
  };
  setNotice('');setRetry(()=>send);void send();
 }
 const nextStep=dossier?.status==='READY'?{label:'Tạo gói hồ sơ',path:'/dossiers/'+id+'/exports'}:dossier?.status==='EXPORTED'?{label:'Bàn giao cho kế toán',path:'/dossiers/'+id+'/handoffs'}:undefined;
 const statusCopy=dossier?.status==='READY'?'Hồ sơ đã sẵn sàng. Tạo gói theo biểu mẫu đã chốt, sau đó ghi nhận bàn giao cho kế toán.':
  dossier?.status==='EXPORTED'?'Gói hồ sơ đã được tạo. Bước tiếp theo là ghi nhận biên nhận bàn giao thực tế.':
  dossier?.status==='HANDED_OFF'?'Đã ghi nhận bàn giao. Hồ sơ đang chờ kế toán được phân công tiếp nhận.':
  dossier?.status==='ACCOUNTING_REVIEW'?'Kế toán đang kiểm soát hồ sơ. Kết quả sẽ được cập nhật vào hồ sơ này.':
  dossier?.status==='ACCEPTED'?'Kế toán đã tiếp nhận hồ sơ. Xem trạng thái thanh toán tại phần theo dõi hồ sơ.':
  dossier?.status==='RETURNED'?'Hồ sơ đã được trả lại. Xem lý do và tạo phiên bản bổ sung từ chi tiết hồ sơ.':
  dossier?.status==='NEEDS_INPUT'?'Hồ sơ còn thiếu thông tin hoặc chứng từ. Xem các mục cần xử lý bên dưới và bổ sung từ chi tiết hồ sơ.':
  dossier?.status==='CANCELLED'?'Hồ sơ đã hủy. Không thể tiếp tục kiểm tra hoặc hoàn tất.':
  dossier?.status==='PROCESSING'?'Hồ sơ đang được xử lý. Cập nhật lại khi có kết quả.':
  currentRun&&run?.blocked?'Còn điều kiện bắt buộc chưa đáp ứng. Mở các kết quả cần xử lý để xem nguyên nhân và bằng chứng.':
  canReady?'Đã có kết quả kiểm tra cho hồ sơ hiện tại. Đọc các cảnh báo trước khi xác nhận hồ sơ sẵn sàng.':
  run&&!currentRun?'Kết quả kiểm tra chưa khớp hồ sơ hiện tại. Cập nhật và kiểm tra lại trước khi hoàn tất.':
  'Kiểm tra các điều kiện trước khi hoàn tất hồ sơ.';
 const content=<>
  <Row className="flex-wrap">
   {!embedded&&<Button disabled={cmd.uncertain||cmd.busy} onClick={()=>navigate('/dossiers/'+id+suffix)}>← Hồ sơ</Button>}
   <Button disabled={frozen} onClick={reload}>Cập nhật</Button>
   {!cmd.uncertain&&(nextStep?<Button variant="primary" disabled={frozen||externalDisabled} onClick={()=>navigate(nextStep.path)}>{nextStep.label}</Button>:
    canReady?<Button variant="primary" disabled={mutationsDisabled} onClick={()=>run&&execute('ready',base+'/ready',{check_run_id:run.id})}>Xác nhận hồ sơ sẵn sàng</Button>:
    (!dossier||dossier.status==='DRAFT')&&<Button variant="primary" busy={cmd.busy} disabled={mutationsDisabled||!canRun} onClick={()=>pin&&execute('check',base+'/checks',{policy_version_id:pin.policy_id})}>Kiểm tra hồ sơ</Button>)}
   {cmd.uncertain&&<Button variant="primary" disabled={busy||externalDisabled||!retry} onClick={()=>retry&&void retry()}>Thử lại đúng yêu cầu</Button>}
  </Row>
  {externalDisabled&&<Alert tone="warning">Lưu thông tin đã sửa và hoàn thiện các chứng từ bắt buộc trước khi tiếp tục.</Alert>}
  {error&&<Alert tone="danger">{error}</Alert>}
  {cmd.error&&<Alert tone="danger">{cmd.error}</Alert>}
  {notice&&<p role="status">{notice}</p>}
  {loading?<Loading label="Đang đọc điều kiện hồ sơ…"/>:dossier&&<>
   {!pin&&!sealedStates.has(dossier.status)?<Alert tone="info">Hồ sơ đã được lưu để tiếp tục bổ sung. Loại hồ sơ chưa có cấu hình chính thức được kích hoạt; cần bộ phận quản trị hoàn tất cấu hình trước khi kiểm tra.</Alert>:
    <Alert tone={sealedStates.has(dossier.status)?'success':currentRun&&run?.blocked?'warning':'info'}>{statusCopy}</Alert>}
   {pin&&!pin.policy_current&&!sealedStates.has(dossier.status)&&<Alert tone="warning">Quy định đang gắn với hồ sơ đã thay đổi. Cần cập nhật phiên bản hồ sơ theo quy định hiện hành.</Alert>}
   {canReady&&<p className="text-muted">Máy chủ sẽ kiểm tra lại chứng từ, cảnh báo và quyền thao tác trước khi chốt phiên bản.</p>}
   {run&&!currentRun&&rows.length>0&&<p className="text-muted">Các kết quả dưới đây chỉ dùng để đối chiếu; chưa đủ điều kiện để chốt hồ sơ hiện tại.</p>}
  </>}
  {job&&<Row className="flex-wrap" aria-live="polite">
   <Badge tone={job.state==='SUCCEEDED'?'success':jobPending?'info':'warning'}>{jobLabels[job.state]}</Badge>
   {jobPending&&<span>{Number.isFinite(job.progress)?Math.max(0,Math.min(100,Math.round(job.progress))):0}%</span>}
   {job.state==='STALE'&&<span>Cập nhật hồ sơ rồi kiểm tra lại.</span>}
   {['FAILED','DEAD_LETTER'].includes(job.state)&&<span>Cập nhật để xem trạng thái. Nếu lỗi còn tiếp diễn, liên hệ bộ phận hỗ trợ.</span>}
  </Row>}
  {pollPaused&&jobPending&&<p role="status">Đã tạm dừng cập nhật tự động. Bấm “Cập nhật” để xem tiến độ mới nhất; yêu cầu kiểm tra vẫn được máy chủ xử lý.</p>}
  {!loading&&rows.length>0&&<TableFrame><table><thead><tr><th>Điều kiện cần xem</th><th>Kết quả</th><th>Mức độ</th><th>Bằng chứng</th><th>Xử lý</th></tr></thead><tbody>{rows.map(row=><tr key={row.id}>
   <td><p>{row.explanation||'Xem chi tiết điều kiện kiểm tra.'}</p><details><summary>Chi tiết đối chiếu</summary><p>Mã điều kiện: {row.rule_id}</p><p>Mã kết quả: {row.reason_code}</p></details></td>
   <td><Badge tone={row.outcome==='PASS'?'success':row.outcome==='NOT_APPLICABLE'?'neutral':row.severity==='BLOCK'?'danger':'warning'}>{outcomeLabels[row.outcome]}</Badge></td>
   <td>{severityLabels[row.severity]}</td>
   <td>{row.evidence_ids.length?row.evidence_ids.map((value,i)=><Button key={value} onClick={()=>setEvidence(value)}>Xem {i+1}</Button>):<span>Chưa có bằng chứng liên kết</span>}</td>
   <td>{row.outcome==='FAIL'&&row.severity==='WARNING'?(acknowledged.includes(row.id)?<span>Đã ghi nhận đọc cảnh báo</span>:<Button disabled={mutationsDisabled||!mayAcknowledge} onClick={()=>{setWarning(row);setReason('')}}>Xác nhận đã đọc</Button>):['FAIL','UNKNOWN','ERROR'].includes(row.outcome)?<span>{row.severity==='BLOCK'?'Cần hoàn thiện điều kiện này':'Xem nội dung kiểm tra'}</span>:<span>—</span>}</td>
  </tr>)}</tbody></table></TableFrame>}
  {!loading&&!error&&pin&&!run&&!jobPending&&dossier&&!sealedStates.has(dossier.status)&&<p>Chưa có kết quả kiểm tra cho phiên bản hồ sơ hiện tại.</p>}
  {!loading&&(cursor||next)&&<Row><Button disabled={frozen||!cursor} onClick={()=>setCursor('')}>Trang đầu</Button><Button disabled={frozen||!next} onClick={()=>setCursor(next)}>Trang tiếp</Button></Row>}
  {warning&&<fieldset disabled={mutationsDisabled} className="nv-fields"><legend>Xác nhận đã đọc cảnh báo</legend><p>{warning.explanation}</p><label>Lý do ghi nhận<Input maxLength={512} value={reason} onChange={e=>setReason(e.target.value)}/></label><p className="text-muted">Xác nhận này ghi lại việc đã đọc; điều kiện chưa đạt vẫn được giữ nguyên.</p><Row><Button disabled={!reason.trim()||!mayAcknowledge} onClick={()=>execute('acknowledge',base+'/acknowledge',{result_id:warning.id,reason:reason.trim()})}>Lưu xác nhận</Button><Button onClick={()=>{setWarning(undefined);setReason('')}}>Đóng</Button></Row></fieldset>}
  {evidence&&<SessionEvidenceViewer dossierId={id} key={evidence} id={evidence} onClose={()=>setEvidence(undefined)}/>}
 </>;
 return embedded?<section className="space-y-2" aria-label="Kiểm tra điều kiện hồ sơ">{content}</section>:<Panel className="space-y-2" aria-label="Kiểm tra điều kiện hồ sơ">{content}</Panel>;
}
