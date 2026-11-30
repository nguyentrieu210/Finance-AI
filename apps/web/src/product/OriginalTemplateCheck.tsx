import {useState,useRef,useEffect} from 'react';
import {Panel,Row,Alert,Input,Button,Select,Dialog,TableFrame} from '../ui-kit';
import {originalSources,verifyOriginal} from './reference-packages/nam-viet-originals';
import {originalMaps} from './reference-packages/nam-viet-original-map';
import {renderOriginalCandidate} from './reference-packages/original-renderer';
import {prefillOriginalDraft,refreshOriginalDraft,type DraftPrefill} from './original-prefill';
type Source=typeof originalSources[number];
const labels:Record<string,string>={document_number:'Số văn bản',document_series:'Ký hiệu',date_day:'Ngày',date_month:'Tháng',date_year:'Năm',document_date:'Ngày lập',requester:'Người lập / đề nghị',department:'Đơn vị',purpose:'Nội dung',requested:'Số tiền đề nghị',amount_words:'Số tiền bằng chữ',beneficiary:'Người nhận',account_number:'Số tài khoản',bank:'Ngân hàng',receive_from:'Nhận từ ngày',receive_by:'Nhận đến ngày',settle_by:'Hạn hoàn ứng',deadline:'Hạn thanh toán',method:'Hình thức',date:'Ngày',name:'Tên chứng từ',number:'Số / STT',amount:'Thành tiền',copy:'Loại bản lưu',quantity:'Số lượng',note:'Ghi chú',item:'Tên hàng hóa / nội dung',address:'Địa chỉ mua hàng',unit:'Đơn vị tính',unit_price:'Đơn giá',employee:'Nhân viên',position:'Chức vụ',start_date:'Ngày đi',end_date:'Ngày về',eligible_days:'Số ngày',daily_rate:'Đơn giá phụ cấp',advance_total:'Tổng tạm ứng',expense_total:'Tổng chi',refund_proposed:'Số tiền hoàn ứng',extra_proposed:'Số tiền chi thêm'};
const groups:Record<string,string>={rows:'Bảng kê',advances:'Các khoản tạm ứng',expenses:'Chứng từ chi',documents:'Danh mục chứng từ'};
const codeOf=(s:Source)=>s.key.split('.')[0];
const previewEnabled=import.meta.env.VITE_ORIGINAL_TEMPLATE_PREVIEW==='true';
export function OriginalTemplateCheck({keys,draftData,preferredKey,embedded=false}:{keys?:readonly string[];draftData?:DraftPrefill;preferredKey?:string;embedded?:boolean}){
 const [result,setResult]=useState<{name:string;message:string;ok:boolean}[]>([]),[busy,setBusy]=useState(false);
 const [verified,setVerified]=useState<{source:Source;file:File}[]>([]),[chosen,setChosen]=useState(''),[open,setOpen]=useState(false),[overrides,setOverrides]=useState<Record<string,{values:Record<string,string>;fingerprint:string}>>({}),[renderBusy,setRenderBusy]=useState(false),[renderError,setRenderError]=useState(''),[renderStatus,setRenderStatus]=useState('');
 const run=useRef(0);
 const sources=originalSources.filter(s=>!keys||keys.includes(s.key));
 const activeKey=preferredKey??chosen;
 const selected=verified.find(v=>v.source.key===activeKey&&sources.some(s=>s.key===v.source.key)),map=selected&&originalMaps[codeOf(selected.source)];
 const fingerprint=JSON.stringify(draftData??null),cached=overrides[activeKey];
 const stale=!!cached&&cached.fingerprint!==fingerprint;
 const values=cached?.values??(selected&&map?prefillOriginalDraft(codeOf(selected.source),map.fields,draftData):{});
 const setValues=(next:Record<string,string>)=>setOverrides(old=>({...old,[activeKey]:{values:next,fingerprint}}));
 useEffect(()=>{setRenderStatus('');setRenderError('')},[activeKey]);
 const fields=map?Object.keys(map.fields):[];
 const tableGroups=[...new Set(fields.filter(k=>k.includes('.')).map(k=>k.split('.')[0]))];
 async function check(files:File[]){
  const seq=++run.current;setBusy(true);setResult([]);setRenderStatus('');setRenderError('');
  const out:typeof result=[],matches:typeof verified=[];
  for(const file of files.slice(0,20)){
   try{const hit=file.size>8*1024*1024?undefined:await verifyOriginal(file);const ok=!!hit&&sources.some(s=>s.key===hit.key);out.push({name:file.name,ok,message:ok?'Khớp từng byte với '+hit!.name:'Không khớp mẫu gốc yêu cầu.'});if(ok&&hit&&!matches.some(v=>v.source.key===hit.key))matches.push({source:hit,file})}
   catch{out.push({name:file.name,ok:false,message:'Không thể kiểm tra SHA-256.'})}
  }
  if(seq===run.current){setResult(out);setVerified(old=>[...old.filter(v=>!matches.some(m=>m.source.key===v.source.key)),...matches]);const first=matches.find(v=>originalMaps[codeOf(v.source)]);setChosen(old=>old||first?.source.key||'');setBusy(false)}
 }
 function change(key:string,value:string){setValues({...values,[key]:value});setRenderStatus('');setRenderError('')}
 function field(key:string,label:string){
  const kind=map?.fields[key][2];const dateType=kind==='cell_date'||kind==='shared_date';
  return <Input aria-label={label} type={dateType?'date':'text'} inputMode={kind==='cell_number'?'decimal':undefined} maxLength={512} value={values[key]??''} onChange={e=>change(key,e.target.value)} disabled={renderBusy||stale}/>
 }
 async function generate(){
  if(!selected||!map||renderBusy||stale||busy)return;
  setRenderBusy(true);setRenderError('');setRenderStatus('');
  try{
   const output=await renderOriginalCandidate(new Uint8Array(await selected.file.arrayBuffer()),map,values);
   const copy=Uint8Array.from(output),extension=selected.source.name.endsWith('.dotx')?'dotx':'xlsx';
   const url=URL.createObjectURL(new Blob([copy.buffer],{type:extension==='dotx'?'application/vnd.openxmlformats-officedocument.wordprocessingml.template':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));
   const a=document.createElement('a');a.href=url;a.download='NHAP-KIEM-THU-'+codeOf(selected.source)+'.'+extension;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
   setRenderStatus('Đã tạo bản kiểm thử trên file nguồn. Cần đối chiếu trực quan, tổng tiền và mẫu in trước khi sử dụng.')
  }catch(e){setRenderError(e instanceof Error?e.message:'Không tạo được bản thử nghiệm.')}finally{setRenderBusy(false)}
 }
 const editor=map&&<div className="space-y-2">{stale&&<Alert tone="warning">Thông tin hồ sơ đã thay đổi. Cập nhật lại dữ liệu trước khi tạo bản mẫu.</Alert>}{draftData&&selected&&<Button disabled={renderBusy} onClick={()=>setValues(refreshOriginalDraft(codeOf(selected.source),map.fields,values,draftData))}>Cập nhật từ thông tin đã nhập</Button>}<Alert tone="warning">Chỉ điền {fields.length} vùng có sẵn. Không thêm dòng, không tự sửa công thức, không ký và không lưu vào hồ sơ. Bản Word giữ định dạng DOTX.</Alert>
 <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">{fields.filter(k=>!k.includes('.')).map(k=><label key={k}>{labels[k]??k}{field(k,labels[k]??k)}</label>)}</div>
 {tableGroups.map(group=>{const groupFields=fields.filter(k=>k.startsWith(group+'.')),rows=[...new Set(groupFields.map(k=>k.split('.')[1]))],cols=[...new Set(groupFields.map(k=>k.split('.')[2]))];return <section key={group}><strong>{groups[group]??group}</strong><TableFrame><table><thead><tr><th>STT</th>{cols.map(c=><th key={c}>{labels[c]??c}</th>)}</tr></thead><tbody>{rows.map(i=><tr key={i}><td>{Number(i)+1}</td>{cols.map(c=><td key={c}>{map.fields[group+'.'+i+'.'+c]?field(group+'.'+i+'.'+c,(labels[c]??c)+' dòng '+(Number(i)+1)):null}</td>)}</tr>)}</tbody></table></TableFrame></section>})}
 {renderError&&<Alert tone="danger">{renderError}</Alert>}{renderStatus&&<Alert tone="info">{renderStatus}</Alert>}</div>;
 const downloadButton=<Button variant="primary" busy={renderBusy} disabled={!map||renderBusy||busy||stale||!Object.values(values).some(Boolean)} onClick={()=>void generate()}>Tải bản nháp theo mẫu</Button>;
 return <Panel className="space-y-2"><strong>Biểu mẫu gốc Nam Việt</strong><Alert tone="info">{embedded?'Chọn tất cả các file gốc của hồ sơ một lần. Mẫu đã xác minh được giữ trong phiên lập hồ sơ này; mở mẫu khác không cần chọn lại.':'Chọn file mẫu gốc để kiểm tra đúng phiên bản.'} Thông tin đã khai báo được điền vào các vùng tương ứng.</Alert>
 <details open={embedded&&!selected||undefined}><summary>Đã nạp {verified.filter(v=>sources.some(s=>s.key===v.source.key)).length} / {sources.length} file gốc</summary><ul>{sources.map(s=><li key={s.key}>{verified.some(v=>v.source.key===s.key)?'✓ ':''}{s.name}</li>)}</ul></details>
 <Row><label>Chọn file gốc<Input type="file" multiple accept=".dotx,.docx,.xlsx,.xlsm,.pdf" disabled={busy||renderBusy} onChange={e=>{void check(Array.from(e.target.files??[]))}}/></label></Row>
 {busy&&<p role="status">Đang đối chiếu…</p>}{result.map((r,i)=><Alert key={i} tone={r.ok?'info':'danger'}>{r.name}: {r.message}</Alert>)}
 {previewEnabled&&!embedded&&verified.some(v=>originalMaps[codeOf(v.source)])&&<Row className="flex-wrap"><Select aria-label="Mẫu gốc đã xác minh" disabled={busy||renderBusy} value={chosen} onChange={e=>setChosen(e.target.value)}>{verified.filter(v=>originalMaps[codeOf(v.source)]).map(v=><option key={v.source.key} value={v.source.key}>{v.source.name}</option>)}</Select><Button variant="primary" disabled={!map} onClick={()=>setOpen(true)}>Mở mẫu để kiểm tra</Button></Row>}
 <Alert tone="warning">Bản kiểm thử chưa phải chứng từ phát hành. M04 và M06 có công thức tổng gốc cần đối chiếu; XLSM 2025 chỉ xác minh nguồn, không chạy VBA hoặc liên kết ngoài. Không tự điền chữ ký, dấu hoặc phê duyệt.</Alert>
 {previewEnabled&&embedded&&preferredKey&&<>{selected&&map?<><strong>{selected.source.name}</strong>{editor}<Row className="justify-end">{downloadButton}</Row></>:<Alert tone="warning">Chưa nạp đúng file gốc của biểu mẫu đang chọn. Chọn file khớp danh mục trên.</Alert>}</>}
 {previewEnabled&&!embedded&&<Dialog title={selected?'Kiểm tra – '+selected.source.name:'Kiểm tra biểu mẫu gốc'} size="wide" open={open} onClose={()=>{if(!renderBusy)setOpen(false)}} footer={<><Button disabled={renderBusy} onClick={()=>setOpen(false)}>Đóng</Button>{downloadButton}</>}>{editor}</Dialog>}
 </Panel>;
}
