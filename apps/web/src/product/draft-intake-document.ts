import {zipSync,unzipSync} from 'fflate';
import {findIntakeReference,type IntakeKind} from './draft-intake.ts';
export const intakeDocumentKind='DRAFT_INTAKE';
export const intakeMime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const MAX_DRAFT_BYTES=256*1024;
export const fields=[['requester','Người đề nghị'],['department','Đơn vị'],['document_date','Ngày lập'],['purpose','Nội dung / lý do'],['requested','Số tiền đề nghị'],['currency','Đơn vị tiền'],['method','Hình thức thanh toán'],['beneficiary','Người nhận / nhà cung cấp'],['account_number','Số tài khoản'],['bank','Ngân hàng'],['deadline','Hạn thanh toán / quyết toán'],['reference_number','Hợp đồng / chứng từ liên quan'],['note','Ghi chú']] as const;
export type DraftData={format:'NV_DRAFT_INTAKE_V1';dossier_id:string;revision:number;version:number;kind:IntakeKind;case_code:string;values:Record<string,string>;rows:{description:string;quantity:string;unit_price:string;amount:string}[]};
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const xml=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&apos;");
function validText(s:unknown,max=1000):s is string{return typeof s==='string'&&s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udfff]/u.test(s)}
function decimal(s:string){return s===''||/^(0|[1-9]\d{0,14})(\.\d{1,6})?$/.test(s)}
export function validateDraft(d:DraftData){
 if(d.format!=='NV_DRAFT_INTAKE_V1'||!uuid.test(d.dossier_id)||!Number.isSafeInteger(d.revision)||d.revision<0||!Number.isSafeInteger(d.version)||d.version<0||!['PAYMENT','ADVANCE','SETTLEMENT'].includes(d.kind)||!findIntakeReference(d.case_code,d.kind))throw Error('Mã hồ sơ hoặc nghiệp vụ không hợp lệ.');
 if(!d.values||typeof d.values!=='object'||Array.isArray(d.values)||Object.keys(d.values).some(k=>!fields.some(f=>f[0]===k))||Object.values(d.values).some(s=>!validText(s)))throw Error('Trường khai báo không hợp lệ.');
 if(!d.values.requester?.trim()||!d.values.purpose?.trim()||!d.values.requested||!decimal(d.values.requested)||!(/^[A-Z]{3}$/).test(d.values.currency??''))throw Error('Cần người đề nghị, nội dung, số tiền hợp lệ và mã tiền tệ.');
 if(!Array.isArray(d.rows)||d.rows.length>30||d.rows.some(r=>!r||Object.keys(r).sort().join(',')!=='amount,description,quantity,unit_price'||!validText(r.description,500)||!validText(r.quantity,24)||!validText(r.unit_price,24)||!validText(r.amount,24)||!decimal(r.quantity)||!decimal(r.unit_price)||!decimal(r.amount)))throw Error('Bảng kê không hợp lệ.');
 if(enc.encode(JSON.stringify(d)).length>16000)throw Error('Dữ liệu nháp vượt giới hạn.');
}
function cell(col:string,row:number,value:string){return '<c r="'+col+row+'" t="inlineStr"><is><t xml:space="preserve">'+xml(value)+'</t></is></c>'}
function sheet(rows:string[][]){return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>cell(String.fromCharCode(65+j),i+1,v)).join('')+'</row>').join('')+'</sheetData></worksheet>'}
export function makeIntakeWorkbook(d:DraftData){
 validateDraft(d);
 const caseName=findIntakeReference(d.case_code,d.kind)!.name;
 const meta=Array.from(enc.encode(JSON.stringify(d)),v=>v.toString(16).padStart(2,'0')).join('');
 // All values are inline text; never emit formula or executable content.
 const entries:Record<string,Uint8Array>={
  '[Content_Types].xml':enc.encode('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'),
  '_rels/.rels':enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
  'xl/workbook.xml':enc.encode('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Khai bao nhap" sheetId="1" r:id="rId1"/><sheet name="Du lieu noi bo" sheetId="2" r:id="rId2"/></sheets></workbook>'),
  'xl/_rels/workbook.xml.rels':enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>'),
  'xl/worksheets/sheet1.xml':enc.encode(sheet([['KHAI BÁO NHÁP – KHÔNG PHẢI BIỂU MẪU BAN HÀNH'],['Nghiệp vụ',caseName],['Mã tham chiếu',d.case_code],...fields.map(([k,l])=>[l,d.values[k]??'']),['Nội dung bảng kê','Số lượng','Đơn giá','Thành tiền khai báo'],...d.rows.map(r=>[r.description,r.quantity,r.unit_price,r.amount])])),
  'xl/worksheets/sheet2.xml':enc.encode(sheet([['NV_DRAFT_INTAKE_V1'],[meta]]))
 };
 const bytes=zipSync(entries,{level:6});if(bytes.length>MAX_DRAFT_BYTES)throw Error('Tệp nháp vượt giới hạn.');return bytes;
}
export function readIntakeWorkbook(bytes:Uint8Array){
 if(!bytes.length||bytes.length>MAX_DRAFT_BYTES)throw Error('Tệp khai báo không hợp lệ.');
 const path='xl/worksheets/sheet2.xml';const parts=unzipSync(bytes,{filter:f=>f.name===path&&f.originalSize<=80000});
 if(!parts[path])throw Error('Thiếu phần dữ liệu khai báo.');
 const raw=dec.decode(parts[path]),match=raw.match(/<c r="A2" t="inlineStr"><is><t xml:space="preserve">([0-9a-f]+)<\/t><\/is><\/c>/);
 if(!match||match[1].length%2||match[1].length>32000)throw Error('Dữ liệu khai báo không hợp lệ.');
 const d=JSON.parse(dec.decode(Uint8Array.from(match[1].match(/../g)!,x=>parseInt(x,16)))) as DraftData;validateDraft(d);return d;
}
export const intakeFilename=(revision:number,version:number)=>'KHAI-BAO-NHAP-R'+revision+'-V'+version+'.xlsx';
export function intakeFileVersion(name:string){const m=name.match(/^KHAI-BAO-NHAP-R(\d+)-V(\d+)\.xlsx$/);return m?{revision:Number(m[1]),version:Number(m[2])}:undefined}
