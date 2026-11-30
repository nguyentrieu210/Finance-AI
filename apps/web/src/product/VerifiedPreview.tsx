import {lazy,Suspense,useEffect,useState} from 'react';
import {sessionApi,message} from './sessionApi';
import type {components} from '../generated/api';
const PdfCanvasViewer=lazy(()=>import('./PdfCanvasViewer'));
const limit=25*1024*1024;
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
async function checkedBlob(path:string,sha:string,signal:AbortSignal,rendered:boolean){
 const u=new URL(path,location.origin);if(u.origin!==location.origin||u.username||u.password||!u.pathname.startsWith('/v1/'))throw Error('Đường dẫn tài liệu không hợp lệ');
 const r=await fetch(u,{credentials:'same-origin',cache:'no-store',redirect:'error',signal});
 if(!r.ok||!r.body)throw Error('Không đọc được tài liệu ('+r.status+')');
 const reader=r.body.getReader();const chunks:Uint8Array<ArrayBuffer>[]=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>limit)throw Error('Tài liệu vượt 25 MiB');chunks.push(new Uint8Array(value))}}finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
 const data=new Uint8Array(total);let at=0;for(const chunk of chunks){data.set(chunk,at);at+=chunk.length}
 if(!/^[a-f0-9]{64}$/.test(sha)||hex(await crypto.subtle.digest('SHA-256',data))!==sha||(rendered&&r.headers.get('x-content-sha256')!==sha))throw Error('SHA-256 không khớp');
 const mime=(r.headers.get('content-type')??'').split(';')[0].trim();
 const pdf=mime==='application/pdf'&&new TextDecoder().decode(data.slice(0,5))==='%PDF-';
 const png=mime==='image/png'&&hex(data.slice(0,8).buffer)==='89504e470d0a1a0a';
 const jpeg=mime==='image/jpeg'&&data[0]===255&&data[1]===216&&data[2]===255;
 if(rendered&&!pdf)throw Error('Bản kết xuất không phải PDF');
 return {blob:new Blob([data],{type:pdf?'application/pdf':png?'image/png':jpeg?'image/jpeg':'application/octet-stream'}),mime:pdf?'application/pdf':png?'image/png':jpeg?'image/jpeg':'application/octet-stream'};
}
export function VerifiedPreview({dossierId,documentId,evidenceId,renderedSha,expectedSha,page,onClose,allowLayoutDraft=false}:{dossierId?:string;documentId?:string;evidenceId?:string;renderedSha?:string;expectedSha?:string;page?:number;onClose:()=>void;allowLayoutDraft?:boolean}){
 const [url,setUrl]=useState(''),[mime,setMime]=useState(''),[pdfBlob,setPdfBlob]=useState<Blob>(),[err,setErr]=useState(''),[busy,setBusy]=useState(true);
 useEffect(()=>{const c=new AbortController();let objectUrl='';setUrl('');setPdfBlob(undefined);setErr('');setBusy(true);async function load(){let path:string,sha:string;
 if(evidenceId&&renderedSha){path='/v1/evidence/'+encodeURIComponent(evidenceId)+'/rendered';sha=renderedSha}
 else {if(!dossierId||!documentId)throw Error('Thiếu phạm vi chứng từ');const base='/v1/dossiers/'+encodeURIComponent(dossierId)+'/documents/'+encodeURIComponent(documentId);const {data}=await sessionApi<components['schemas']['Download']>(base+'/download',{signal:c.signal});const u=new URL(data.url,location.origin);if(u.origin!==location.origin||u.pathname!==base+'/content'||Date.parse(data.expires_at)<=Date.now()||(expectedSha&&expectedSha!==data.sha256))throw Error('Biên nhận tải xuống không hợp lệ');path=u.href;sha=data.sha256}
 const result=await checkedBlob(path,sha,c.signal,!!renderedSha);if(c.signal.aborted)return;objectUrl=URL.createObjectURL(result.blob);setUrl(objectUrl);setMime(result.mime);if(result.mime==='application/pdf')setPdfBlob(result.blob)
 }load().catch(e=>{if(!c.signal.aborted)setErr(message(e))}).finally(()=>{if(!c.signal.aborted)setBusy(false)});return()=>{c.abort();if(objectUrl)URL.revokeObjectURL(objectUrl)}},[dossierId,documentId,evidenceId,renderedSha,expectedSha]);
 return <section className="space-y-2 border border-current/20 p-2 rounded"><div className="nv-row"><strong>{renderedSha?'PDF kết xuất':'Tài liệu gốc'}</strong><button type="button" onClick={onClose}>Đóng xem trước</button>{url&&<a href={url} download="finance-verified-document">Tải bản đã kiểm tra hash</a>}</div>{busy&&<p role="status">Đang đọc và kiểm tra SHA-256…</p>}{err&&<p role="alert">{err}</p>}{url&&<><p>SHA-256 khớp biên nhận. {page&&page>0?'Trang '+page:''}</p>{mime==='application/pdf'?<Suspense fallback={<p role="status">Đang tải công cụ PDF…</p>}>{pdfBlob&&<PdfCanvasViewer key={url} blob={pdfBlob} initialPage={page} allowLayoutDraft={allowLayoutDraft&&!evidenceId&&!renderedSha}/>}</Suspense>:mime.startsWith('image/')?<img src={url} className="max-h-[60vh] max-w-full object-contain" alt="Tài liệu gốc đã xác minh"/>:<p>Định dạng này chỉ hỗ trợ tải xuống an toàn, không chạy nội dung trong trình duyệt.</p>}</>}</section>
}
