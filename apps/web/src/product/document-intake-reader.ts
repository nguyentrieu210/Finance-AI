import {unzipSync} from 'fflate';
import {readLegacyWord} from './legacy-word-reader';
import {prepareOcrImage,readOcrPages,canvasBlob,MAX_SCAN_PAGES,type OcrPage,type OcrProgress} from './document-intake-ocr';
import {INTAKE_MAX_BYTES,INTAKE_MIMES,recognizeIntake,type IntakeAnalysis,type SourceLine} from './document-intake';
const MAX_XML=1024*1024,MAX_TOTAL_XML=5*MAX_XML,MAX_ENTRIES=500,MAX_LINES=3000,MAX_TEXT=180000;
const decode=new TextDecoder('utf-8',{fatal:true});
function xml(bytes:Uint8Array){
 const text=decode.decode(bytes);
 if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('Tài liệu XML không an toàn.');
 const d=new DOMParser().parseFromString(text,'application/xml');
 if(d.getElementsByTagName('parsererror').length)throw Error('Tài liệu Office không hợp lệ.');
 return d;
}
const nodes=(root:Document|Element,name:string)=>Array.from(root.getElementsByTagNameNS('*',name));
const textOf=(el:Element)=>nodes(el,'t').map(n=>n.textContent??'').join('');
function bounded(lines:SourceLine[]){
 if(lines.length>MAX_LINES||lines.reduce((n,l)=>n+l.text.length,0)>MAX_TEXT)throw Error('Tài liệu vượt giới hạn nội dung đọc trước.');
 return lines;
}
/** Only inspect selected XML parts. Reject huge archives, duplicate members, encrypted/ZIP64 and macros. */
function officeParts(bytes:Uint8Array,extension:string){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(bytes.length<22||v.getUint32(0,true)!==0x04034b50)throw Error('Không đúng định dạng Office.');
 let e=bytes.length-22;
 while(e>=0&&bytes.length-e<=65557&&v.getUint32(e,true)!==0x06054b50)e--;
 if(e<0||bytes.length-e>65557||e+22+v.getUint16(e+20,true)!==bytes.length||v.getUint16(e+4,true)||v.getUint16(e+6,true))throw Error('Cấu trúc ZIP không hỗ trợ.');
 const n=v.getUint16(e+10,true),size=v.getUint32(e+12,true),offset=v.getUint32(e+16,true);
 if(n<1||n>MAX_ENTRIES||n!==v.getUint16(e+8,true)||offset+size!==e)throw Error('Tài liệu Office vượt giới hạn hoặc dùng ZIP64.');
 let pos=offset,total=0;const seen=new Set<string>(),allowed=new Set<string>();
 for(let i=0;i<n;i++){
  if(pos+46>e||v.getUint32(pos,true)!==0x02014b50)throw Error('Danh mục ZIP không hợp lệ.');
  const flags=v.getUint16(pos+8,true),compression=v.getUint16(pos+10,true),packed=v.getUint32(pos+20,true),unpacked=v.getUint32(pos+24,true),nameLen=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),local=v.getUint32(pos+42,true);
  const end=pos+46+nameLen+extra+comment;
  if(end>e||local+30>offset||(flags&1)!==0||packed===0xffffffff||unpacked===0xffffffff||v.getUint32(local,true)!==0x04034b50)throw Error('Tệp nén không hợp lệ hoặc được mã hóa.');
  const name=decode.decode(bytes.subarray(pos+46,pos+46+nameLen));
  const dataStart=local+30+v.getUint16(local+26,true)+v.getUint16(local+28,true);
  if(dataStart+packed>offset||seen.has(name)||/(^|\/)\.\.($|\/)|\\|^\//.test(name)||/(?:vbaProject|\/activeX\/|\/embeddings\/)/i.test(name))throw Error('Thành phần tài liệu không hỗ trợ.');
  seen.add(name);
  const pick=extension==='docx'?name==='word/document.xml':name==='xl/sharedStrings.xml'||/^xl\/worksheets\/sheet\d+\.xml$/.test(name);
  if(pick){total+=unpacked;if(unpacked>MAX_XML||total>MAX_TOTAL_XML||![0,8].includes(compression)||compression===0&&packed!==unpacked)throw Error('Tài liệu vượt giới hạn giải nén.');allowed.add(name)}
  pos=end;
 }
 if(pos!==e||!seen.has('[Content_Types].xml')||!allowed.size)throw Error('Thiếu thành phần Office được hỗ trợ.');
 return unzipSync(bytes,{filter:f=>allowed.has(f.name)&&f.originalSize<=MAX_XML});
}
function readOffice(bytes:Uint8Array,extension:string):{lines:SourceLine[];issues:string[]}{
 const parts=officeParts(bytes,extension),lines:SourceLine[]=[],issues:string[]=[];
 if(extension==='docx'){
  const main=parts['word/document.xml'];if(!main)throw Error('Thiếu nội dung Word.');
  const doc=xml(main);
  for(const [i,p] of nodes(doc,'p').entries()){const text=textOf(p).trim();if(text)lines.push({text,location:'Word · đoạn '+(i+1)})}
  for(const [i,row] of nodes(doc,'tr').entries()){
   const cells=Array.from(row.children).filter(c=>c.localName==='tc').map(c=>textOf(c).trim()).filter(Boolean);
   if(cells.length===2)lines.push({text:cells.join('\t'),location:'Word · hàng bảng '+(i+1)+' (hai ô)'});
  }
 }else{
  const shared=parts['xl/sharedStrings.xml']?nodes(xml(parts['xl/sharedStrings.xml']),'si').map(textOf):[];
  for(const path of Object.keys(parts).filter(k=>/^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort()){
   for(const row of nodes(xml(parts[path]),'row')){
    const cells:{ref:string;text:string}[]=[];
    for(const c of nodes(row,'c')){
     const ref=c.getAttribute('r')??'',type=c.getAttribute('t')??'';
     if(!/^[A-Z]{1,3}[1-9]\d{0,6}$/.test(ref))continue;
     if(nodes(c,'f').length){issues.push('Có ô công thức; không sử dụng giá trị tính toán chưa đối chiếu.');continue}
     const raw=nodes(c,'v')[0]?.textContent??'';
     const text=(type==='inlineStr'?textOf(c):type==='s'&&/^\d+$/.test(raw)?shared[Number(raw)]??'':type==='e'||type==='b'?'':raw).trim();
     if(!text)continue;
     cells.push({ref,text});lines.push({text,location:path+'!'+ref});
    }
    if(cells.length===2)lines.push({text:cells.map(c=>c.text).join('\t'),location:path+'!'+cells[0].ref+':'+cells[1].ref});
    if(lines.length>MAX_LINES)throw Error('Tài liệu có quá nhiều ô để đọc trước.');
   }
  }
 }
 return {lines:bounded(lines),issues:Array.from(new Set(issues))};
}
async function readPdf(bytes:Uint8Array,signal?:AbortSignal):Promise<{lines:SourceLine[];pages:OcrPage[];issues:string[]}>{
 if(decode.decode(bytes.slice(0,5))!=='%PDF-')throw Error('Không đúng định dạng PDF.');
 const [{getDocument,GlobalWorkerOptions},{default:workerUrl}]=await Promise.all([import('pdfjs-dist'),import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
 GlobalWorkerOptions.workerSrc=workerUrl;
 const task=getDocument({data:bytes,enableXfa:false,stopAtErrors:true,useWasm:false,useWorkerFetch:false,isImageDecoderSupported:false,isOffscreenCanvasSupported:false,maxImageSize:24_000_000,canvasMaxAreaInBytes:32_000_000});
 const abort=()=>void task.destroy().catch(()=>{});signal?.addEventListener('abort',abort,{once:true});
 let timer:ReturnType<typeof setTimeout>|undefined;
 try{
  return await Promise.race([(async()=>{
   const doc=await task.promise;if(doc.numPages<1||doc.numPages>30)throw Error('Chỉ đọc trước PDF tối đa 30 trang.');
   const lines:SourceLine[]=[],pages:OcrPage[]=[],issues:string[]=[];
   for(let page=1;page<=doc.numPages;page++){
    if(signal?.aborted)throw Error('Đã dừng đọc PDF.');
    const p=await doc.getPage(page),content=await p.getTextContent();const before=lines.length;let buffer='',line=1;
    const flush=()=>{if(buffer.trim())lines.push({text:buffer.trim(),location:'PDF · trang '+page+' · dòng '+line++});buffer=''};
    for(const item of content.items)if('str' in item){buffer+=(buffer?' ':'')+item.str;if(item.hasEOL)flush()}
    flush();bounded(lines);
    if(lines.length===before){
     if(pages.length>=MAX_SCAN_PAGES){issues.push('PDF còn trang scan chưa đọc; chỉ OCR tối đa 4 trang mỗi lượt.');p.cleanup();continue}
     const native=p.getViewport({scale:1});
     if(!Number.isFinite(native.width)||!Number.isFinite(native.height)||native.width<=0||native.height<=0)throw Error('Kích thước trang PDF không hợp lệ.');
     const scale=Math.min(3,2600/Math.max(native.width,native.height),Math.sqrt(4_000_000/(native.width*native.height)));
     const viewport=p.getViewport({scale}),canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
     const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Không thể kết xuất trang PDF.');
     try{await p.render({canvas,canvasContext:ctx,viewport,background:'#fff'}).promise;pages.push({image:await canvasBlob(canvas),location:'PDF scan · trang '+page})}finally{canvas.width=canvas.height=1}
    }
    p.cleanup();
   }return {lines,pages,issues:[...new Set(issues)]};
  })(),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('Quá thời hạn đọc PDF.')),20000)})]);
 }finally{if(timer)clearTimeout(timer);signal?.removeEventListener('abort',abort);await task.destroy().catch(()=>{})}
}
export async function analyzeDocument(input:File,onProgress?:OcrProgress,signal?:AbortSignal):Promise<IntakeAnalysis>{
 const extension=input.name.split('.').pop()?.toLowerCase()??'',mime=INTAKE_MIMES[extension];
 if(!mime||!input.size||input.size>INTAKE_MAX_BYTES)throw Error('Chọn PDF, JPG/PNG, DOC, DOCX hoặc XLSX tối đa 10 MiB.');
 if(input.type&&input.type!=='application/octet-stream'&&input.type!==mime)throw Error('Định dạng và phần mở rộng tệp không khớp.');
 const file=input.type===mime?input:new File([input],input.name,{type:mime,lastModified:input.lastModified});
 const bytes=new Uint8Array(await file.arrayBuffer());
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 const image=extension==='png'||extension==='jpg'||extension==='jpeg';
 if(image){
  const valid=extension==='png'?[137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b):bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
  if(!valid)throw Error('Không đúng định dạng ảnh.');
  const prepared=await prepareOcrImage(file,bytes);
  if(!prepared)return {state:'needs_ocr',method:'ocr',file,sha256:hash,...recognizeIntake([]),issues:['Ảnh quá nhỏ để OCR. Chọn ảnh rõ hơn hoặc bổ sung ở bước 3.']};
  try{
   const ocr=await readOcrPages([{image:prepared,location:'Ảnh gốc (ảnh xử lý OCR)'}],onProgress,signal),result=recognizeIntake(ocr.lines);
   return {state:ocr.lines.length?'read':'needs_ocr',method:'ocr',file,sha256:hash,...result,issues:[...ocr.issues,...result.issues,...(!ocr.lines.length?['Không đọc được dòng chữ đủ rõ. Cần đối chiếu ảnh gốc.']:[])]};
  }catch{if(signal?.aborted)throw Error('Đã dừng OCR.');return {state:'needs_ocr',method:'ocr',file,sha256:hash,...recognizeIntake([]),issues:['OCR chưa thực hiện được. Tệp vẫn được giữ để chọn nghiệp vụ thủ công hoặc thử lại.']}}
 }
 if(extension==='pdf'){
  const parsed=await readPdf(bytes,signal);let ocrLines:SourceLine[]=[],issues=[...parsed.issues];
  if(parsed.pages.length){try{const ocr=await readOcrPages(parsed.pages,onProgress,signal);ocrLines=ocr.lines;issues.push(...ocr.issues)}catch{if(signal?.aborted)throw Error('Đã dừng OCR.');issues.push('Có trang scan chưa OCR được; đối chiếu tài liệu gốc.')} }
  const lines=bounded([...parsed.lines,...ocrLines]),result=recognizeIntake(lines);
  return {state:lines.length?'read':'needs_ocr',method:parsed.pages.length?(parsed.lines.length?'mixed':'ocr'):'text',file,sha256:hash,...result,issues:[...issues,...result.issues,...(!lines.length?['Không tìm thấy nội dung đủ rõ. Cần đối chiếu thủ công.']:[])]};
 }
 const parsed=extension==='doc'?readLegacyWord(bytes):readOffice(bytes,extension),result=recognizeIntake(bounded(parsed.lines));
 return {state:parsed.lines.length?'read':'needs_ocr',method:'text',file,sha256:hash,...result,issues:[...parsed.issues,...result.issues,...(!parsed.lines.length?['Không tìm thấy lớp văn bản. Cần đối chiếu thủ công.']:[])]};
}
