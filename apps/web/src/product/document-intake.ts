import {intakeCases,type IntakeKind} from './draft-intake.ts';
import {fields} from './draft-intake-document.ts';

export const INTAKE_MAX_BYTES=10*1024*1024;
export const INTAKE_ACCEPT='.pdf,.jpg,.jpeg,.png,.doc,.docx,.xlsx';
export const INTAKE_MIMES:Record<string,string>={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
export const legacyWordSource=(file:File)=>file.type==='application/msword'||/\.doc$/i.test(file.name);
export type SourceLine={text:string;location:string;ocrConfidence?:number;ocrBox?:{x0:number;y0:number;x1:number;y1:number};extractor?:string};
export type IntakeCandidate={key:string;label:string;raw:string;value:string;location:string;quote:string;ocrConfidence?:number;ocrBox?:SourceLine['ocrBox'];extractor?:string};
export type IntakeAnalysis={state:'read'|'needs_ocr';method?:'text'|'ocr'|'mixed';file:File;sha256:string;matches:string[];kinds:IntakeKind[];documentKinds:string[];candidates:IntakeCandidate[];issues:string[]};
export type ConfirmedIntake={file:File;sha256:string;state:IntakeAnalysis['state'];method?:IntakeAnalysis['method'];caseCode:string;candidates:IntakeCandidate[];documentKinds:string[]};
export const normalize=(s:string)=>s.normalize('NFC').trim().replace(/\s+/g,' ').toLocaleLowerCase('vi-VN');
const labels=new Map<string,string>(fields.flatMap(([key,label])=>[[normalize(label),key]]));
for(const [label,key] of [['họ và tên','requester'],['họ tên người đề nghị','requester'],['bộ phận','department'],['nội dung','purpose'],['lý do','purpose'],['tổng số tiền đề nghị','requested'],['số tiền tạm ứng','requested'],['số tiền thanh toán','requested'],['số tiền quyết toán','requested'],['loại tiền','currency'],['tiền tệ','currency'],['người thụ hưởng','beneficiary'],['tên ngân hàng','bank']])labels.set(label,key);
const titles:Record<string,{kind?:IntakeKind;documentKind:string}>={
 'đề nghị tạm ứng':{kind:'ADVANCE',documentKind:'ADVANCE_REQUEST'},'giấy đề nghị tạm ứng':{kind:'ADVANCE',documentKind:'ADVANCE_REQUEST'},
 'quyết toán tạm ứng':{kind:'SETTLEMENT',documentKind:'ADVANCE_SETTLEMENT'},'giấy thanh toán tiền tạm ứng':{kind:'SETTLEMENT',documentKind:'ADVANCE_SETTLEMENT'},
 'đề nghị thanh toán':{kind:'PAYMENT',documentKind:'PAYMENT_REQUEST'},'giấy đề nghị thanh toán':{kind:'PAYMENT',documentKind:'PAYMENT_REQUEST'},
 'đề nghị thanh toán của nhà cung cấp':{kind:'PAYMENT',documentKind:'SUPPLIER_PAYMENT_REQUEST'},
 'hóa đơn':{kind:'PAYMENT',documentKind:'INVOICE'},'hóa đơn giá trị gia tăng':{kind:'PAYMENT',documentKind:'VAT_INVOICE'},'hóa đơn bán hàng':{kind:'PAYMENT',documentKind:'ORDINARY_PURCHASE_INVOICE'},
 'hợp đồng':{documentKind:'CONTRACT'},'hợp đồng kinh tế':{documentKind:'CONTRACT'},'hợp đồng mua bán':{documentKind:'CONTRACT'},'phụ lục hợp đồng':{documentKind:'CONTRACT_APPENDIX'},
 'biên bản nghiệm thu':{kind:'PAYMENT',documentKind:'ACCEPTANCE_RECORD'},'phiếu chi':{documentKind:'PAYMENT_VOUCHER'},'bảng kê công tác phí':{kind:'SETTLEMENT',documentKind:'OTHER_EVIDENCE'},
};
const textValue=(s:string)=>s.length>0&&s.length<=1000&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udfff]/u.test(s);
const decimal=/^(0|[1-9]\d{0,14})(\.\d{1,6})?$/;
function currency(raw:string){const t=raw.trim().toUpperCase();return /^(VND|VNĐ|Đ|ĐỒNG)$/.test(t)?'VND':/^[A-Z]{3}$/.test(t)?t:undefined}
function dateValue(raw:string){const a=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/),b=raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);if(!a&&!b)return;const y=Number(a?a[1]:b![3]),m=Number(a?a[2]:b![2]),d=Number(a?a[3]:b![1]);if(y<1900||y>2100)return;const dt=new Date(Date.UTC(y,m-1,d));if(dt.getUTCFullYear()!==y||dt.getUTCMonth()!==m-1||dt.getUTCDate()!==d)return;return [String(y),String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-')}
/** Never guess a currency or the meaning of a single thousands/decimal separator. */
function amountValue(raw:string,unit:string|undefined){
 const explicit=raw.match(/\s*(VND|VNĐ|USD|EUR|CNY|JPY|KRW|đ|đồng)$/i);
 const actual=explicit?currency(explicit[1]):unit;
 if(!actual||explicit&&unit&&actual!==unit)return;
 const t=raw.slice(0,explicit?.index??raw.length).trim();
 if(/^\d+$/.test(t)&&decimal.test(t))return {value:t,currency:actual};
 // At least two grouping separators are unambiguous for integer amounts.
 if(/^\d{1,3}(?:\.\d{3}){2,}$/.test(t)||/^\d{1,3}(?:,\d{3}){2,}$/.test(t)||/^\d{1,3}(?: \d{3})+$/.test(t)){
  const value=t.replace(/[., ]/g,'');if(decimal.test(value))return {value,currency:actual};
 }
 if(actual!=='VND'&&decimal.test(t)&&!/\.\d{3}$/.test(t))return {value:t,currency:actual};
 return;
}
export function recognizeIntake(lines:readonly SourceLine[]){
 const hits=new Set<string>(),kinds=new Set<IntakeKind>(),docs=new Set<string>(),issues:string[]=[];
 const rawByKey=new Map<string,{raw:string;line:SourceLine}[]>();
 for(const line of lines.slice(0,3000)){
  if(line.ocrConfidence!==undefined&&(!Number.isFinite(line.ocrConfidence)||line.ocrConfidence<70)){issues.push('Có dòng OCR chưa đủ rõ; cần đối chiếu.');continue}
  const t=normalize(line.text),title=Object.hasOwn(titles,t)?titles[t]:undefined;
  if(title){if(title.kind)kinds.add(title.kind);docs.add(title.documentKind)}
  const m=line.text.match(/^([^:\t]{1,100})\s*[:\t]\s*(.+)$/s);
  const business=m&&normalize(m[1])==='nghiệp vụ'?normalize(m[2]):t;
  for(const c of intakeCases)if(business===normalize(c.name)||business===normalize(c.code)){hits.add(c.code);kinds.add(c.kind as IntakeKind)}
  if(!m)continue;const key=labels.get(normalize(m[1])),raw=m[2].trim();
  if(!key||!textValue(raw))continue;
  if(['requested','currency','account_number','document_date','deadline'].includes(key)&&line.ocrConfidence!==undefined&&line.ocrConfidence<85){issues.push('Giá trị tài chính từ OCR chưa đủ rõ; cần nhập và đối chiếu.');continue}
  const arr=rawByKey.get(key)??[];arr.push({raw,line});rawByKey.set(key,arr);
 }
 const unique=(key:string)=>{const arr=rawByKey.get(key);if(!arr?.length)return;const distinct=new Set(arr.map(x=>x.raw));if(distinct.size!==1){issues.push('Có nhiều giá trị khác nhau cho '+(fields.find(f=>f[0]===key)?.[1]??key)+'. Cần đối chiếu.');return}return arr[0]};
 const rawCurrency=unique('currency'),unit=rawCurrency?currency(rawCurrency.raw):undefined;
 const rawAmount=unique('requested'),amount=rawAmount&&(!rawByKey.has('currency')||unit)?amountValue(rawAmount.raw,unit):undefined;
 const candidates:IntakeCandidate[]=[];
 const add=(key:string,entry:{raw:string;line:SourceLine},value:string)=>{if(textValue(value))candidates.push({key,label:fields.find(f=>f[0]===key)![1],raw:entry.raw,value,location:entry.line.location,quote:entry.line.text,ocrConfidence:entry.line.ocrConfidence,ocrBox:entry.line.ocrBox,extractor:entry.line.extractor})};
 for(const [key] of fields){
  if(key==='requested'){if(amount&&rawAmount)add(key,rawAmount,amount.value);else if(rawAmount)issues.push('Số tiền hoặc đơn vị tiền chưa rõ; nhập và xác nhận thủ công.');continue}
  if(key==='currency'){if(unit&&rawCurrency)add(key,rawCurrency,unit);else if(amount&&rawAmount)add(key,rawAmount,amount.currency);continue}
  const entry=unique(key);if(!entry)continue;
  const value=key==='document_date'||key==='deadline'?dateValue(entry.raw):key==='method'?(['Chuyển khoản','Tiền mặt'].find(v=>normalize(v)===normalize(entry.raw))):entry.raw;
  if(value)add(key,entry,value);else issues.push('Chưa xác định định dạng '+(fields.find(f=>f[0]===key)?.[1]??key)+'.');
 }
 if(kinds.size>1)issues.push('Tài liệu có dấu hiệu thuộc nhiều nhóm nghiệp vụ. Hãy chọn nghiệp vụ cụ thể.');
 const matches=Array.from(hits);
 return {matches,kinds:Array.from(kinds),documentKinds:Array.from(docs),candidates,issues:Array.from(new Set(issues))};
}
export function candidateValues(candidates:readonly IntakeCandidate[]):Record<string,string>{
 const result:Record<string,string>={};
 for(const c of candidates)if(fields.some(f=>f[0]===c.key)&&textValue(c.value))result[c.key]=c.value;
 // The amount and its currency must travel together. Never apply an amount to a default currency.
 if(result.requested&&(!result.currency||!decimal.test(result.requested)))delete result.requested;
 return result;
}
type FormField={key:string;label?:string;type:string;options?:string[]|null;source_path?:string;visible_if?:{field:string;equals:unknown}|null};
export function officialValues(schema:readonly FormField[],candidates:readonly IntakeCandidate[],prior:Record<string,unknown>){
 const values={...prior},suggested=candidateValues(candidates),visible=new Set<string>();let applied=0;
 for(const f of schema){
  if(f.visible_if&&(!visible.has(f.visible_if.field)||values[f.visible_if.field]!==f.visible_if.equals))continue;visible.add(f.key);
  if(f.source_path||Object.hasOwn(values,f.key))continue;
  const key=f.label?labels.get(normalize(f.label)):(fields.some(v=>v[0]===f.key)?f.key:undefined);if(!key||!suggested[key])continue;
  const v=suggested[key];
  if(f.type==='money'&&key==='requested'&&suggested.currency){values[f.key]={amount:v,currency:suggested.currency};applied++}
  else if(f.type==='date'&&(key==='document_date'||key==='deadline')&&dateValue(v)){values[f.key]=v;applied++}
  else if(f.type==='enum'&&f.options?.includes(v)){values[f.key]=v;applied++}
  else if(f.type==='text'&&key!=='requested'){values[f.key]=v;applied++}
 }
 return {values,applied};
}
