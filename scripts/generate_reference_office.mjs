// Generate clean, generic Office assets for the optional reference package.
// No original files, company data, signatures, macros, named ranges or Office formulas.
import {mkdirSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {deflateRawSync} from 'node:zlib';

const out=fileURLToPath(new URL('../apps/web/public/reference-packages/employee-supplier-v1/',import.meta.url));
mkdirSync(out,{recursive:true});
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const xml=s=>'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+s;
const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const rels=x=>xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+x.map(([id,type,target])=>'<Relationship Id="'+id+'" Type="'+rel+type+'" Target="'+target+'"/>').join('')+'</Relationships>');
const types=x=>xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+x.map(([name,type])=>'<Override PartName="/'+name+'" ContentType="application/vnd.openxmlformats-officedocument.'+type+'+xml"/>').join('')+'</Types>');
function crc32(data){let c=0xffffffff;for(const b of data){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0}
// Deterministic small ZIP writer: UTF-8 paths, raw deflate, no zip64 or metadata.
function zip(entries){
 const locals=[],centrals=[];let offset=0,centralSize=0;
 for(const [path,source] of Object.entries(entries)){
  const name=Buffer.from(path),data=Buffer.from(source),packed=deflateRawSync(data),crc=crc32(data);
  const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(8,8);header.writeUInt16LE(33,12);header.writeUInt32LE(crc,14);header.writeUInt32LE(packed.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(name.length,26);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x800,8);central.writeUInt16LE(8,10);central.writeUInt16LE(33,14);central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(name.length,28);central.writeUInt32LE(offset,42);
  locals.push(header,name,packed);centrals.push(central,name);offset+=header.length+name.length+packed.length;centralSize+=central.length+name.length;
 }
 const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(Object.keys(entries).length,8);end.writeUInt16LE(Object.keys(entries).length,10);end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);return Buffer.concat([...locals,...centrals,end]);
}
const d=k=>'{{declared.'+k+'}}';
const r=(g,k)=>'{{declared_table.'+g+'.row.'+k+'}}';
const t=(g,k)=>'{{declared_table.'+g+'.total.'+k+'}}';
const status=g=>'{{declared_table.'+g+'.total_status}}';
const p=(value,{bold=false,center=false,size=22,after=90}={})=>'<w:p><w:pPr><w:spacing w:after="'+after+'"/>'+(center?'<w:jc w:val="center"/>':'')+'</w:pPr><w:r><w:rPr>'+(bold?'<w:b/>':'')+'<w:sz w:val="'+size+'"/></w:rPr><w:t xml:space="preserve">'+esc(value)+'</w:t></w:r></w:p>';
const kv=(label,key)=>p(label+': '+d(key));
function wordTable(headers,seed,total){
 const width=Math.floor(9500/headers.length);
 const row=(values,header=false)=>'<w:tr>'+(header?'<w:trPr><w:tblHeader/></w:trPr>':'')+values.map(v=>'<w:tc><w:tcPr><w:tcW w:w="'+width+'" w:type="dxa"/>'+(header?'<w:shd w:fill="E7EEF5"/>':'')+'</w:tcPr>'+p(v,{bold:header,size:19,after:50})+'</w:tc>').join('')+'</w:tr>';
 return '<w:tbl><w:tblPr><w:tblW w:w="9500" w:type="dxa"/><w:tblBorders>'+['top','left','bottom','right','insideH','insideV'].map(k=>'<w:'+k+' w:val="single" w:sz="4" w:color="9CA9B7"/>').join('')+'</w:tblBorders></w:tblPr><w:tblGrid>'+headers.map(()=>'<w:gridCol w:w="'+width+'"/>').join('')+'</w:tblGrid>'+row(headers,true)+row(seed)+(total?row(total):'')+'</w:tbl>';
}
const notice='BẢN THAM CHIẾU – DỮ LIỆU KHAI BÁO, CHƯA XÁC MINH. KHÔNG THAY THẾ PHÊ DUYỆT.';
const common=()=>[kv('Số văn bản','document_number'),kv('Ngày lập','document_date'),kv('Người đề nghị','requester'),kv('Đơn vị','department'),kv('Nội dung / lý do','purpose')].join('');
const bank=()=>[kv('Chuyển khoản','bank_transfer'),kv('Đơn vị / cá nhân nhận tiền','beneficiary'),kv('Số tài khoản','account_number'),kv('Tại ngân hàng','bank')].join('');
const money=()=>[p('Số tiền đề nghị: '+d('requested')+' '+d('currency')),kv('Bằng chữ','amount_words')].join('');
const footer=()=>p('Lưu ý: bổ sung chứng từ gốc theo quy trình và quy định hiện hành của doanh nghiệp.',{size:20})+p('Người đề nghị / Bộ phận / Kế toán / Người phê duyệt: thực hiện theo thẩm quyền được ban hành.',{size:20})+p('Chữ ký và quyết định phê duyệt không được tạo tự động.',{size:19});
function docx(name,title,body){
 const document=xml('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+p('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM',{center:true,bold:true,size:21})+p('Độc lập – Tự do – Hạnh phúc',{center:true,size:21})+p(title,{center:true,bold:true,size:30,after:180})+p(notice,{center:true,bold:true,size:17,after:140})+body+footer()+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1100" w:right="1200" w:bottom="1100" w:left="1200"/></w:sectPr></w:body></w:document>');
 writeFileSync(join(out,name+'.docx'),zip({'[Content_Types].xml':types([['word/document.xml','wordprocessingml.document.main']]),'_rels/.rels':rels([['rId1','officeDocument','word/document.xml']]),'word/document.xml':document}));
}
docx('DNTU','ĐỀ NGHỊ TẠM ỨNG',common()+money()+bank()+p('Thời hạn nhận: từ '+d('receive_from')+' đến '+d('receive_by'))+kv('Hạn cuối hoàn ứng','settle_by')+kv('Dư nợ tạm ứng tham chiếu','prior_balance')+kv('Số tiền tạm ứng đợt này','requested'));
docx('QTTU','QUYẾT TOÁN TẠM ỨNG',common()+bank()+kv('Phạm vi quyết toán','settlement_mode')+
 p('I. Số tiền đã tạm ứng',{bold:true})+wordTable(['Hình thức','Ngày tạm ứng','Số tiền','Trạng thái'],[r('advances','method'),r('advances','date'),r('advances','amount'),r('advances','_status')],['Tổng cộng (I)','',t('advances','amount'),status('advances')])+
 p('II. Số tiền đề nghị thanh toán – chứng từ chi',{bold:true})+wordTable(['Tên chứng từ','Số chứng từ','Ngày chứng từ','Số tiền','Trạng thái'],[r('expenses','name'),r('expenses','number'),r('expenses','date'),r('expenses','amount'),r('expenses','_status')],['Tổng cộng (II)','','',t('expenses','amount'),status('expenses')])+money()+kv('Số tiền đề xuất thu hoàn ứng','refund_proposed')+kv('Số tiền đề xuất chi thêm','extra_proposed'));
docx('DNTT','ĐỀ NGHỊ THANH TOÁN',common()+money()+kv('Thời hạn thanh toán','deadline')+kv('Nhà cung cấp','supplier')+bank()+kv('Hợp đồng / báo giá','contract_ref')+kv('Đợt thanh toán','installment')+
 p('Chứng từ kèm theo',{bold:true})+wordTable(['Tên chứng từ','Số','Ngày','Loại bản lưu','SL','Ghi chú','Trạng thái'],['name','number','date','copy','quantity','note','_status'].map(k=>r('documents',k))));

const sheetNS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const styles=xml('<styleSheet xmlns="'+sheetNS+'"><fonts count="3"><font><sz val="11"/></font><font><b/><sz val="11"/></font><font><b/><sz val="16"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE7EEF5"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>'+['left','right','top','bottom'].map(k=>'<'+k+' style="thin"><color rgb="FF9CA9B7"/></'+k+'>').join('')+'<diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>');
function xlsx(name,title,group,headers,keys,widths,extra){
 const last=String.fromCharCode(64+headers.length);
 const row=(n,cells,style,height)=>'<row r="'+n+'" ht="'+height+'" customHeight="1">'+cells.map((value,i)=>'<c r="'+String.fromCharCode(65+i)+n+'" s="'+style+'" t="inlineStr"><is><t xml:space="preserve">'+esc(value)+'</t></is></c>').join('')+'</row>';
 const amountIndex=keys.indexOf('amount'),statusIndex=keys.indexOf('_status');if(amountIndex<0||statusIndex<0)throw Error('Missing total or label');
 const totals=keys.map((_,i)=>i===0?'TỔNG CỘNG':i===amountIndex?t(group,'amount'):i===statusIndex?status(group):'');
 const rows=[row(1,[title+' · '+name],1,30),row(2,[notice],0,30),row(3,['Họ tên người lập bảng kê: '+d('requester')],0,20),row(4,['Đơn vị: '+d('department')+' | Tiền tệ: '+d('currency')+(extra?' | '+extra:'')],0,24),row(5,headers,2,42),row(6,keys.map(k=>r(group,k)),3,32),row(7,totals,4,28),row(8,['Người lập / Người kiểm tra: thực hiện theo quy định doanh nghiệp.'],0,24)];
 const sheet=xml('<worksheet xmlns="'+sheetNS+'"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:'+last+'8"/><sheetFormatPr defaultRowHeight="18"/><cols>'+widths.map((v,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+v+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows.join('')+'</sheetData><mergeCells count="5">'+[1,2,3,4,8].map(n=>'<mergeCell ref="A'+n+':'+last+n+'"/>').join('')+'</mergeCells><pageMargins left="0.3" right="0.3" top="0.5" bottom="0.5" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>');
 writeFileSync(join(out,name+'.xlsx'),zip({'[Content_Types].xml':types([['xl/workbook.xml','spreadsheetml.sheet.main'],['xl/worksheets/sheet1.xml','spreadsheetml.worksheet'],['xl/styles.xml','spreadsheetml.styles']]),'_rels/.rels':rels([['rId1','officeDocument','xl/workbook.xml']]),'xl/workbook.xml':xml('<workbook xmlns="'+sheetNS+'" xmlns:r="'+rel.slice(0,-1)+'"><sheets><sheet name="'+name+'" sheetId="1" r:id="rId1"/></sheets></workbook>'),'xl/_rels/workbook.xml.rels':rels([['rId1','worksheet','worksheets/sheet1.xml'],['rId2','styles','styles.xml']]),'xl/worksheets/sheet1.xml':sheet,'xl/styles.xml':styles}));
}
xlsx('M04','BẢNG KÊ PHỤ CẤP CÔNG TÁC PHÍ','travel',['STT','Họ và tên người đi công tác','Chức vụ','Ngày bắt đầu','Ngày kết thúc','Số ngày tính công tác phí','Đơn giá phụ cấp công tác phí','Thành tiền','Trạng thái'],['_number','employee','position','start_date','end_date','eligible_days','daily_rate','amount','_status'],[7,25,17,15,15,15,20,18,18]);
xlsx('M05','BẢNG KÊ MUA HÀNG','purchases',['STT','Tên hàng hóa','Địa chỉ mua hàng','Đơn vị tính','Số lượng','Đơn giá','Thành tiền','Trạng thái'],['_number','item','address','unit','quantity','unit_price','amount','_status'],[7,30,30,13,13,18,20,18],'Người đi mua: '+d('buyer'));
xlsx('M06','BẢNG KÊ DỰ TRÙ TẠM ỨNG','estimate',['STT','Tên hàng hóa / dịch vụ / nội dung chi phí','Đơn vị tính','Số lượng','Đơn giá','Thành tiền','Ghi chú','Trạng thái'],['_number','item','unit','quantity','unit_price','amount','note','_status'],[7,38,13,13,18,20,24,18]);
console.log('Generated 6 generic reference Office assets at '+out);
