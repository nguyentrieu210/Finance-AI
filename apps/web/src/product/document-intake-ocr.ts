import type {SourceLine} from './document-intake';
import type {Worker as OcrWorker} from 'tesseract.js';
export type OcrProgress=(message:string)=>void;
export type OcrPage={image:Blob;location:string};
const MAX_PIXELS=4_000_000,MAX_INPUT_PIXELS=24_000_000,MAX_SIDE=2800,MAX_OCR_PAGES=4;
function localAsset(path:string){const url=new URL(path,location.href);if(url.origin!==location.origin||!['https:','http:'].includes(url.protocol))throw Error('Tài nguyên OCR phải cùng máy chủ.');return url.href}
/** Inspect dimensions before allocating a decoded bitmap. */
function imageSize(bytes:Uint8Array,mime:string){
 const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(mime==='image/png'){
  if(bytes.length<33||v.getUint32(8)!==13||v.getUint32(12)!==0x49484452)throw Error('Ảnh PNG thiếu thông tin kích thước.');
  return {width:v.getUint32(16),height:v.getUint32(20)};
 }
 let pos=2;
 while(pos<bytes.length-4){
  if(bytes[pos++]!==255)break;
  while(bytes[pos]===255)pos++;
  const marker=bytes[pos++];
  if(marker===0xda||marker===0xd9)break;
  if(marker===0xd8||marker===1||marker>=0xd0&&marker<=0xd7)continue;
  if(pos+2>bytes.length)break;const len=v.getUint16(pos);
  if(len<2||pos+len>bytes.length)break;
  if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&len>=7)return {height:v.getUint16(pos+3),width:v.getUint16(pos+5)};
  pos+=len;
 }
 throw Error('Không xác định được kích thước JPEG.');
}
export async function prepareOcrImage(file:File,bytes:Uint8Array):Promise<Blob|null>{
 const {width,height}=imageSize(bytes,file.type);
 if(!width||!height||width*height>MAX_INPUT_PIXELS||Math.max(width,height)>12000)throw Error('Ảnh vượt giới hạn 24 triệu điểm ảnh.');
 if(width<32||height<32)return null;
 const bmp=await createImageBitmap(file,{imageOrientation:'from-image'});
 try{
  const scale=Math.min(1,MAX_SIDE/Math.max(bmp.width,bmp.height),Math.sqrt(MAX_PIXELS/(bmp.width*bmp.height)));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.floor(bmp.width*scale));canvas.height=Math.max(1,Math.floor(bmp.height*scale));
  const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Trình duyệt không hỗ trợ xử lý ảnh.');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bmp,0,0,canvas.width,canvas.height);
  try{return await canvasBlob(canvas)}finally{canvas.width=canvas.height=1}
 }finally{bmp.close()}
}
export function canvasBlob(canvas:HTMLCanvasElement){return new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Không tạo được ảnh để OCR.')),'image/png'))}
/** A single bounded worker per document; only same-origin pinned assets, no persistent OCR cache. */
export async function readOcrPages(pages:OcrPage[],onProgress?:OcrProgress,signal?:AbortSignal):Promise<{lines:SourceLine[];issues:string[]}>{
 if(!pages.length)return {lines:[],issues:[]};
 if(pages.length>MAX_OCR_PAGES)throw Error('Chỉ đọc tối đa 4 trang scan mỗi lượt.');
 let worker:OcrWorker|undefined,expired=false,timer:ReturnType<typeof setTimeout>|undefined;
 const controller=new AbortController();
 const abort=()=>controller.abort();
 signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();
 const stop=()=>{expired=true;controller.abort();if(worker)void worker.terminate().catch(()=>{})};
 const work=async()=>{
  onProgress?.('Đang nạp mô hình OCR tiếng Việt…');
  const {createWorker,OEM,PSM}=await import('tesseract.js');
  const root='/assets/finance-ocr/v7/';
  const workerPath=root+'worker.js',corePath=root+'core-lstm.js';
  if(controller.signal.aborted)throw Error('Đã dừng OCR.');
  let pageIndex=0;
  worker=await createWorker('vie+eng',OEM.LSTM_ONLY,{
   workerPath:localAsset(workerPath),corePath:localAsset(corePath),langPath:localAsset(root.slice(0,-1)),
   workerBlobURL:false,cacheMethod:'none',gzip:true,legacyLang:false,legacyCore:false,
   logger:m=>{if(!expired&&m.status==='recognizing text')onProgress?.('Đang OCR trang '+(pageIndex+1)+'/'+pages.length+' · '+Math.round(m.progress*100)+'%')},
   errorHandler:()=>{controller.abort()}
  });
  if(expired||controller.signal.aborted){await worker.terminate();throw Error('Đã dừng OCR.')}
  await worker.setParameters({tessedit_pageseg_mode:PSM.AUTO,user_defined_dpi:'250'});
  const lines:SourceLine[]=[],issues:string[]=[];
  for(pageIndex=0;pageIndex<pages.length;pageIndex++){
   if(controller.signal.aborted)throw Error('Đã dừng OCR.');
   onProgress?.('Đang đọc chữ trang '+(pageIndex+1)+'/'+pages.length+'…');
   const page=pages[pageIndex],result=await worker.recognize(page.image,{}, {blocks:true,text:true});
   let lineNo=0;
   for(const block of result.data.blocks??[])for(const paragraph of block.paragraphs)for(const line of paragraph.lines){
    lineNo++;
    const text=line.text.trim();if(!text)continue;
    const confidence=Math.min(line.confidence,...line.words.map(w=>w.confidence));
    // Ignore low-confidence OCR lines rather than guessing; flag the omitted content.
    if(!Number.isFinite(confidence)||confidence<70){issues.push('Có dòng OCR chất lượng thấp; đối chiếu ảnh gốc.');continue}
    lines.push({text,location:page.location+' · dòng '+lineNo+' · OCR '+Math.round(confidence)+'%',ocrConfidence:confidence,ocrBox:line.bbox,extractor:'tesseract.js 7.0.0'});
    if(lines.length>3000)throw Error('Ảnh có quá nhiều dòng.');
   }
  }
  return {lines,issues:[...new Set(issues)]};
 };
 try{
  return await Promise.race([work(),new Promise<never>((_,reject)=>{
   timer=setTimeout(()=>{stop();reject(Error('OCR vượt thời hạn 90 giây. Hãy thử ảnh rõ hơn.'))},90000);
   controller.signal.addEventListener('abort',()=>{stop();reject(Error('Không thể tiếp tục OCR. Có thể chọn nghiệp vụ thủ công.'))},{once:true});
  })]);
 }finally{if(timer)clearTimeout(timer);signal?.removeEventListener('abort',abort);stop()}
}
export const MAX_SCAN_PAGES=MAX_OCR_PAGES;
