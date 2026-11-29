import { useEffect, useRef, useState } from 'react';
import type { Config } from '../financial/financeClient';

const base = '/__diagnostics/knowledge/rag';
const schema = 'finance.knowledge.rag.v1';
type Source = {chunk_id:string;clause_id:string;excerpt:string;source_page:number;source_digest:string;distance:number};
type Context = {schema:string;policy_id:string;policy_version:number;embedding_model_sha256:string;target_clause:string;advisory_only:boolean;sources:Source[]};
type Proposal = {kind:'CLAUSE_REVISION'|'RULE_DRAFT';policy_id:string;base_version:number;target_clause:string;proposed_text:string;reason:string;citations:{chunk_id:string;quote:string}[]};
type Output = {schema:string;embedding_model_sha256:string;proposal:Proposal};
type Validated = {advisory_only:boolean;model_output_verified:boolean;draft:Proposal & {requires_human_review:boolean}};

function parseVector(raw:string):number[] {
  const vector:unknown = JSON.parse(raw);
  if (!Array.isArray(vector) || vector.length<16 || vector.length>4096 ||
      vector.some(v=>typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>1e6) ||
      !vector.some(v=>Math.abs(v)>1e-12)) throw new Error('Vector không hợp lệ (16–4096 chiều).');
  return vector as number[];
}

async function post<T>(token:string,path:string,body:unknown,signal:AbortSignal):Promise<T> {
  const result=await fetch(path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
    cache:'no-store',credentials:'omit',redirect:'error',signal,body:JSON.stringify(body)});
  if(!result.ok) throw new Error(result.status===409?'Phiên bản hoặc nguồn đã thay đổi. Tra cứu lại.':result.status===403?'Không có quyền hoặc model chưa được phê duyệt.':'HTTP '+result.status);
  return await result.json() as T;
}

export function RagDraft({token,config,onSubmitted}:{token:string;config:Config;onSubmitted:()=>void}) {
  const [clause,setClause]=useState('');
  const [model,setModel]=useState('');
  const [query,setQuery]=useState('');
  const [vector,setVector]=useState('');
  const [context,setContext]=useState<Context|null>(null);
  const [raw,setRaw]=useState('');
  const [validated,setValidated]=useState<Output|null>(null);
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  const retry=useRef<{body:string;id:string}|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  function reset(){setContext(null);setValidated(null);setRaw('');setStatus('');}
  function payload(){
    if(!/^[0-9a-f]{64}$/.test(model)||!query.trim()||!clause)throw new Error('Thiếu model digest, từ khóa hoặc điều khoản.');
    return {kind:config.dossier_kind,day:new Date().toISOString().slice(0,10),q:query.trim(),model_sha256:model,vector:parseVector(vector),target_clause:clause,limit:10};
  }
  async function run(task:(signal:AbortSignal)=>Promise<void>){
    if(busy||!token)return;
    const abort=new AbortController();request.current?.abort();request.current=abort;setBusy(true);setStatus('');
    try{await task(abort.signal);}catch(e){if(!abort.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối.');}
    finally{if(!abort.signal.aborted)setBusy(false);}
  }
  function retrieve(){
    reset();
    void run(async signal=>{
      const result=await post<Context>(token,base,payload(),signal);
      if(signal.aborted)return;
      if(result.schema!==schema||result.policy_id!==config.id||result.policy_version!==config.version||
        result.target_clause!==clause||result.embedding_model_sha256!==model||result.advisory_only!==true||!Array.isArray(result.sources))
        throw new Error('Nguồn không khớp chính sách đang mở.');
      setContext(result);setStatus('Đã truy xuất nguồn đã phê duyệt. Không có lệnh gọi AI.');
    });
  }
  function validate(){
    setValidated(null);
    void run(async signal=>{
      if(!context||!raw.trim())return;
      const response:Output=JSON.parse(raw);
      const result=await post<Validated>(token,base,{...payload(),response},signal);
      if(signal.aborted)return;
      if(result.advisory_only!==true||result.model_output_verified!==false||!result.draft.requires_human_review||
        result.draft.policy_id!==config.id||result.draft.base_version!==config.version)throw new Error('Kết quả không đúng hợp đồng.');
      setValidated(response);setStatus('Trích dẫn hợp lệ. Nội dung vẫn cần người có thẩm quyền xem xét.');
    });
  }
  function submit(){
    if(!validated)return;
    const body=JSON.stringify(validated);
    if(retry.current?.body!==body)retry.current={body,id:crypto.randomUUID()};
    const id=retry.current.id;
    void run(async signal=>{
      const receipt=await post<{id:string;advisory_only:boolean}>(token,base+'/submit',{id,response:validated},signal);
      if(signal.aborted)return;
      if(receipt.id!==id||receipt.advisory_only!==true)throw new Error('Biên nhận không hợp lệ.');
      retry.current=null;reset();setStatus('Đã lưu đề xuất để xét duyệt độc lập.');onSubmitted();
    });
  }
  return <details className="space-y-2">
    <summary>Soạn đề xuất dựa trên Semantic RAG (vector có sẵn)</summary>
    <p>Chỉ sử dụng vector được tạo trong môi trường đã được phê duyệt. Không chuyển nguồn sang dịch vụ AI bên ngoài.</p>
    <fieldset disabled={busy} className="space-y-2">
      <label>Điều khoản đích<select value={clause} onChange={e=>{setClause(e.target.value);reset();}}>
        <option value="">Chọn điều khoản</option>{config.clauses.map(c=><option key={c.id} value={c.id}>{c.key}</option>)}
      </select></label>
      <label>SHA-256 model embedding<input value={model} maxLength={64} onChange={e=>{setModel(e.target.value.trim().toLowerCase());reset();}}/></label>
      <label>Từ khóa<input value={query} maxLength={256} onChange={e=>{setQuery(e.target.value);reset();}}/></label>
      <label>Vector truy vấn JSON<textarea value={vector} maxLength={262144} onChange={e=>{setVector(e.target.value);reset();}}/></label>
      <button type="button" onClick={retrieve}>Truy xuất nguồn</button>
    </fieldset>
    {context&&<div className="space-y-2">
      <p>Chính sách {context.policy_id} · v{context.policy_version}</p>
      {context.sources.map(s=><div key={s.chunk_id}><p>Chunk <code>{s.chunk_id}</code> · Trang {s.source_page} · Khoảng cách {s.distance.toFixed(3)}</p>
        <blockquote>{s.excerpt}</blockquote><p>SHA-256: <code>{s.source_digest}</code></p></div>)}
      <fieldset disabled={busy} className="space-y-2">
        <button type="button" onClick={()=>{setValidated(null);setRaw(JSON.stringify({schema,embedding_model_sha256:model,proposal:{
          kind:'CLAUSE_REVISION',policy_id:config.id,base_version:config.version,target_clause:clause,
          proposed_text:'',reason:'',citations:context.sources.filter(s=>s.clause_id===clause).slice(0,1).map(s=>({chunk_id:s.chunk_id,quote:s.excerpt}))
        }},null,2));}}>Tạo khung đề xuất có dẫn nguồn</button>
        <label>Đề xuất JSON từ môi trường được phê duyệt hoặc soạn thủ công<textarea value={raw} maxLength={262144} rows={12} onChange={e=>{setRaw(e.target.value);setValidated(null);}}/></label>
        <button type="button" disabled={!raw.trim()} onClick={validate}>Kiểm tra lại nguồn</button>
      </fieldset>
      {validated&&<div><p>{validated.proposal.proposed_text}</p><p>{validated.proposal.reason}</p>
        <button type="button" disabled={busy} onClick={submit}>Xác nhận gửi đề xuất để xét duyệt</button></div>}
    </div>}
    <p role="status">{status}</p>
  </details>;
}
