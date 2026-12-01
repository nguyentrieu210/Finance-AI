import {useEffect,useRef,useState} from 'react';
import {Alert,Badge,Button,FileUpload,Icon,Row,Select,Checkbox} from '../ui-kit';
import {intakeCases,intakeGroup,intakeLabel} from './draft-intake';
import {INTAKE_ACCEPT,INTAKE_MAX_BYTES,legacyWordSource,candidateValues,type IntakeAnalysis,type ConfirmedIntake} from './document-intake';
import {analyzeDocument} from './document-intake-reader';
import {useUnsavedChanges} from './useUnsavedChanges';

const kindLabels={ADVANCE:'Tạm ứng',SETTLEMENT:'Quyết toán',PAYMENT:'Thanh toán'};
const required=['requester','purpose','requested','currency'];
/** Pre-create suggestions only; the parent owns the authenticated, idempotent create. */
export function DocumentIntakePanel({disabled,uncertain,onConfirm,onStatus,legacyUpload=false}:{disabled:boolean;uncertain:boolean;legacyUpload?:boolean;onConfirm:(source:ConfirmedIntake)=>void;onStatus:(status:string)=>void}){
 const [analysis,setAnalysis]=useState<IntakeAnalysis>(),[reading,setReading]=useState(false),[error,setError]=useState(''),[chosen,setChosen]=useState(''),[included,setIncluded]=useState<string[]>([]);
 const generation=useRef(0),controller=useRef<AbortController|undefined>(undefined);
 const [readProgress,setReadProgress]=useState('Đang đọc tài liệu…');
 useEffect(()=>()=>{generation.current++;controller.current?.abort()},[]);
 useEffect(()=>{onStatus(reading?'Đang đọc tài liệu…':analysis?analysis.state==='read'?'Đã đọc trước · chờ xác nhận':'Cần OCR · chờ chọn nghiệp vụ':error?'Đọc tài liệu chưa thành công':'')},[analysis,reading,error,onStatus]);
 useUnsavedChanges(!!analysis||reading,'Tệp đọc trước chưa được đưa vào hồ sơ. Rời màn hình sẽ bỏ tài liệu và đề xuất đang chuẩn bị. Bạn có muốn rời đi?');
 async function read(files:File[]){
  if(disabled)return;
  controller.current?.abort();const c=new AbortController();controller.current=c;
  const token=++generation.current;setReadProgress('Đang đọc tài liệu…');
  setAnalysis(undefined);setChosen('');setIncluded([]);setError('');setReading(!!files.length);
  if(!files.length)return;
  try{
   const result=await analyzeDocument(files[0],text=>{if(token===generation.current)setReadProgress(text)},c.signal);
   if(token!==generation.current)return;
   setAnalysis(result);setIncluded(result.candidates.map(c=>c.key));
   if(result.matches.length===1&&result.kinds.length===1)setChosen(result.matches[0]);
  }catch(e){if(token===generation.current)setError(e instanceof Error?e.message:'Không đọc được tài liệu.')}
  finally{if(token===generation.current){setReading(false);controller.current=undefined}}
 }
 const applied=analysis?.candidates.filter(c=>included.includes(c.key))??[],values=candidateValues(applied);
 const selected=intakeCases.find(c=>c.code===chosen);
 const missing=required.filter(key=>!values[key]).length;
 function confirm(){
  if(disabled||reading||!analysis||!selected)return;
  const candidates=applied.filter(c=>Object.hasOwn(values,c.key));
  onConfirm({file:analysis.file,sha256:analysis.sha256,state:analysis.state,method:analysis.method,caseCode:selected.code,candidates,documentKinds:analysis.documentKinds});
 }
 return <section className="nv-intake-assistant" aria-label="Trợ lý lập hồ sơ từ tài liệu">
  <Row className="nv-intake-assistant-head"><Icon name="filePlus" size={20}/><strong>Finance AI · Lập hồ sơ từ tài liệu</strong><Badge tone="info">OCR tại máy · quy tắc</Badge></Row>
  <p className="nv-intake-assistant-note">Chọn ảnh, PDF, Excel XLSX hoặc Word DOC/DOCX. Trợ lý đọc văn bản hoặc OCR tiếng Việt/Anh ngay trong trình duyệt; chưa gửi tài liệu ra ngoài hoặc tạo hồ sơ.</p>
  <FileUpload label="Tải tài liệu để nhận diện" accept={INTAKE_ACCEPT} maxBytes={INTAKE_MAX_BYTES} disabled={disabled||reading} onFiles={files=>void read(files)}/>
  {reading&&<Row className="flex-wrap"><p role="status"><Icon name="hourglass"/> {readProgress}</p><Button disabled={disabled} onClick={()=>{generation.current++;controller.current?.abort();controller.current=undefined;setReading(false);setError('Đã dừng đọc tài liệu. Chọn lại tệp để tiếp tục.')}}>Dừng đọc</Button></Row>}
  {error&&<Alert tone="danger">{error}</Alert>}
  {analysis&&<div className="nv-intake-assistant-result">
   <Row className="flex-wrap justify-between"><strong className="break-all">{analysis.file.name}</strong><Badge tone={analysis.state==='read'?'info':'warning'}>{analysis.state==='read'?(analysis.method==='ocr'?'Đã OCR tại máy':analysis.method==='mixed'?'Đã đọc văn bản và OCR':'Đã đọc lớp văn bản'):'Cần OCR'}</Badge></Row>
   {analysis.kinds.length>0?<p>Nhóm đề xuất: <strong>{analysis.kinds.map(k=>kindLabels[k]).join(' / ')}</strong></p>:<p>Chưa xác định nghiệp vụ từ nội dung. Hãy chọn thủ công.</p>}
   <label>Chọn nghiệp vụ để tạo hồ sơ<Select aria-label="Xác nhận nghiệp vụ từ tài liệu" value={chosen} disabled={disabled||reading} onChange={e=>setChosen(e.target.value)}><option value="">Chọn trường hợp cụ thể</option>
    {analysis.matches.length>0&&<optgroup label="Khớp tên nghiệp vụ">{intakeCases.filter(c=>analysis.matches.includes(c.code)).map(c=><option key={c.code} value={c.code}>{intakeLabel(c)}</option>)}</optgroup>}
    {(['ADVANCE','SETTLEMENT','PAYMENT'] as const).map(k=><optgroup key={k} label={kindLabels[k]}>{intakeCases.filter(c=>c.kind===k&&!analysis.matches.includes(c.code)).map(c=><option key={c.code} value={c.code}>{c.kind==='PAYMENT'?intakeGroup(c.code)+' – ':''}{c.name}</option>)}</optgroup>)}
   </Select></label>
   {analysis.candidates.length>0&&<div className="nv-intake-candidates"><Row className="justify-between flex-wrap"><strong>Dữ liệu đề xuất</strong><small>{applied.length}/{analysis.candidates.length} trường đã chọn</small></Row>
    {analysis.candidates.map(c=><div className="nv-intake-candidate" key={c.key}><Checkbox disabled={disabled} checked={included.includes(c.key)} onChange={e=>setIncluded(old=>e.target.checked?[...old,c.key]:old.filter(k=>k!==c.key))} label={<span><strong>{c.label}</strong> · {c.value}</span>}/><small className="nv-intake-source" title={c.quote}>{c.location} · {c.raw}</small></div>)}
   </div>}
   <p className="nv-intake-assistant-note">{missing?missing+' trường thiết yếu chưa có dữ liệu đề xuất; bổ sung ở bước 2.':'Đã có đề xuất cho 4 trường thiết yếu; vẫn cần đối chiếu trước khi lưu.'}</p>
   {legacyWordSource(analysis.file)&&<Alert tone="info">{legacyUpload?'Có thể giữ và tải nguyên bản Word .doc ở bước 3 nếu tệp đạt kiểm tra cấu trúc và an toàn.':'Đọc trực tiếp Word .doc được hỗ trợ ở bước 1. Máy chủ lưu chứng từ chưa nhận định dạng này; khi bổ sung căn cứ ở bước 3, hãy đính kèm bản PDF hoặc DOCX đã chuyển đổi và đối chiếu với tệp gốc.'}</Alert>}
   {analysis.issues.map((issue,i)=><Alert key={i} tone="warning">{issue}</Alert>)}
   {analysis.documentKinds.length>0&&<small>Đã nhận diện loại tài liệu đề xuất; xác nhận loại chứng từ ở bước 3.</small>}
   <Row className="justify-between flex-wrap">
    <Button disabled={disabled||uncertain} onClick={()=>{generation.current++;setAnalysis(undefined);setChosen('');setIncluded([]);setError('')}}>Bỏ tài liệu</Button>
    <Button variant="primary" disabled={disabled||reading||!selected} onClick={confirm}>Xác nhận và tạo hồ sơ <Icon name="arrowRight"/></Button>
   </Row>
   <small>OCR và nhận diện theo nội dung, không dùng mô hình AI bên ngoài. Dữ liệu chỉ là đề xuất, chưa được kiểm tra tài chính.</small>
  </div>}
 </section>;
}
