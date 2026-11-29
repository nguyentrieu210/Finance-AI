import {useEffect,useRef,useState} from 'react';
import {EscalationQueue} from './EscalationQueue';
import {RiskCases} from './RiskCases';
import type {components} from '../../generated/api';
type Risk=components['schemas']['Risk'];
type Waiver=components['schemas']['Waiver'];
type Command={path:string;key:string;body:string;version:number;dossier:string;kind:'request'|'approve'|'reject'|'revoke'};
export function RiskWorkbench(){
 const[token,setToken]=useState(''),[connected,setConnected]=useState(false);
 const[risks,setRisks]=useState<Risk[]>([]),[waivers,setWaivers]=useState<Waiver[]>([]);
 const[dossier,setDossier]=useState(''),[result,setResult]=useState(''),[version,setVersion]=useState('');
 const[reason,setReason]=useState(''),[evidence,setEvidence]=useState(''),[expiry,setExpiry]=useState('');
 const[selected,setSelected]=useState<Waiver>();
 const[status,setStatus]=useState('Chưa kết nối.'),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false);
 const credential=useRef(''), pending=useRef<Command|null>(null), active=useRef(false);
 const abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>{credential.current='';abort.current?.abort();},[]);
 function uuid(s:string){return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);}
 async function run(task:(signal:AbortSignal)=>Promise<void>){
   if(active.current||!credential.current)return;
   active.current=true;setBusy(true);const c=new AbortController();abort.current=c;
   try{await task(c.signal);}catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Không kết nối được.');}
   finally{if(!c.signal.aborted){active.current=false;setBusy(false);}}
 }
 async function fetchJson(path:string,signal:AbortSignal,init:RequestInit={}){
   return fetch(path,{...init,headers:{Authorization:'Bearer '+credential.current,...init.headers},signal,cache:'no-store',redirect:'error',credentials:'omit'});
 }
 async function load(signal:AbortSignal){
   if(!uuid(dossier))throw new Error('Nhập đúng UUID hồ sơ.');
   const w=await fetchJson('/v1/dossiers/'+encodeURIComponent(dossier)+'/waivers?limit=100',signal);
   if(!w.ok)throw new Error('Không tải được ngoại lệ: HTTP '+w.status);
   const page=await w.json() as {items:Waiver[];next_cursor?:string};
   if(!Array.isArray(page.items))throw new Error('Danh sách không hợp lệ.');
   if(signal.aborted)return;
   setWaivers(page.items);setSelected(undefined);setConnected(true);
   // Finance approver may read waivers without requester risk-list access.
   const r=await fetchJson('/v1/risks?limit=20',signal);
   if(r.ok&&!signal.aborted)setRisks(((await r.json()) as {items:Risk[]}).items);
   if(!signal.aborted)setStatus('Đã tải ngoại lệ theo quyền. '+(page.next_cursor?'Danh sách giới hạn 100 bản ghi.':'Nhập phiên bản hồ sơ hiện hành để ghi lệnh.'));
 }
 function submit(kind:Command['kind']){
   if(!pending.current){
     const v=Number(version), why=reason.trim(), ev=evidence.split(/[\s,;]+/).filter(Boolean);
     if(!uuid(dossier)||!version.trim()||!Number.isSafeInteger(v)||v<0||!why||why.length>4096||ev.length>64||!ev.every(uuid)||new Set(ev).size!==ev.length){
       setStatus('Kiểm tra UUID, phiên bản, lý do và evidence.');return;
     }
     if(kind==='request'&&!uuid(result)){setStatus('Nhập ID kết quả kiểm tra.');return;}
     if(kind!=='request'&&!selected){setStatus('Chọn ngoại lệ.');return;}
     if((kind==='approve'||kind==='reject')&&selected?.state!=='REQUESTED')return;
     if(kind==='revoke'&&selected?.state!=='APPROVED'&&selected?.state!=='EXPIRED')return;
     let expires_at:string|undefined;
     if(kind==='approve'){
       const dt=new Date(expiry);
       if(!Number.isFinite(dt.getTime())||dt.getTime()<=Date.now()){setStatus('Chọn thời hạn trong tương lai.');return;}
       expires_at=dt.toISOString();
     }
     const base='/v1/dossiers/'+encodeURIComponent(dossier)+'/waivers';
     const path=kind==='request'?base:kind==='revoke'?'/__diagnostics/dossiers/'+encodeURIComponent(dossier)+'/waivers/'+encodeURIComponent(selected!.id)+'/revoke':base+'/'+encodeURIComponent(selected!.id)+'/decision';
     const body=kind==='request'?{result_id:result,reason:why,evidence_ids:ev}:kind==='revoke'?{reason:why,evidence_ids:ev}:{decision:kind==='approve'?'APPROVED':'REJECTED',expires_at,reason:why,evidence_ids:ev};
     pending.current={path,key:crypto.randomUUID(),body:JSON.stringify(body),version:v,dossier,kind};
   }
   const command=pending.current;
   setUncertain(true);
   void run(async signal=>{
     const response=await fetchJson(command.path,signal,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':command.key,'If-Finance-Version':'"v1:dossier:'+command.dossier+':'+command.version+'"'},body:command.body});
     if(!response.ok){
       if(response.status<500){pending.current=null;setUncertain(false);}
       throw new Error('HTTP '+response.status+(response.status>=500?' — thử lại đúng lệnh.':' — kiểm tra quyền, dữ liệu và phiên bản.'));
     }
     const receipt=await response.json() as {id?:string;waiver_id?:string};
     if(!receipt.id||(command.kind==='revoke'&&receipt.waiver_id!==selected?.id))throw new Error('Biên nhận không khớp; thử lại đúng lệnh.');
     pending.current=null;setUncertain(false);setReason('');setEvidence('');
     await load(signal);
     if(!signal.aborted)setStatus(command.kind==='revoke'?'Đã thu hồi ngoại lệ. Không tự giải phóng hạn mức hoặc thay đổi thanh toán.':'Đã ghi nhận lệnh ngoại lệ.');
   });
 }
 function disconnect(){
   abort.current?.abort();credential.current='';active.current=false;pending.current=null;setBusy(false);setConnected(false);setUncertain(false);setRisks([]);setWaivers([]);setSelected(undefined);setReason('');setEvidence('');setStatus('Đã ngắt.');
 }
 return <section className="space-y-2"><h2>Risk & waiver</h2><RiskCases/><EscalationQueue/>
  <p>Ngoại lệ chỉ có hiệu lực với kết quả FAIL được cho phép. UNKNOWN, ERROR và rule không cho phép ngoại lệ vẫn chặn.</p>
  <label>Token sandbox<input type="password" value={token} disabled={connected||busy} onChange={e=>setToken(e.target.value)}/></label>
  <label>Hồ sơ UUID<input value={dossier} disabled={busy||uncertain} onChange={e=>{setDossier(e.target.value);setWaivers([]);setSelected(undefined);setVersion('');}}/></label>
  <div className="actions"><button disabled={busy||uncertain||(!connected&&!token.trim())||!uuid(dossier)} onClick={()=>{if(!connected){credential.current=token.trim();setToken('');}void run(load);}}>{connected?'Tải danh sách':'Kết nối'}</button><button disabled={busy||uncertain} onClick={disconnect}>Ngắt</button></div>
  <h3>Risk signals</h3><div className="table-wrap"><table><thead><tr><th>Code</th><th>Severity</th><th>State</th></tr></thead><tbody>{risks.map(x=><tr key={x.id}><td>{x.code}</td><td>{x.severity}</td><td>{x.state}</td></tr>)}</tbody></table></div>
  <h3>Ngoại lệ</h3><div className="table-wrap"><table><thead><tr><th>State</th><th>Reason</th><th>Expiry</th><th/></tr></thead><tbody>{waivers.map(x=><tr key={x.id}><td>{x.state}</td><td>{x.reason}</td><td>{x.expires_at??''}</td><td><button disabled={busy||uncertain} onClick={()=>{setSelected(x);setReason('');setEvidence('');}}>Chọn</button></td></tr>)}</tbody></table></div>
  <fieldset disabled={!connected||busy||uncertain}>
   <label>Phiên bản hồ sơ<input inputMode="numeric" value={version} onChange={e=>setVersion(e.target.value)}/></label>
   <label>ID kết quả cần xin ngoại lệ<input value={result} onChange={e=>setResult(e.target.value)}/></label>
   <label>Lý do<textarea value={reason} maxLength={4096} onChange={e=>setReason(e.target.value)}/></label>
   <label>Evidence UUID (phân cách dấu phẩy)<textarea value={evidence} onChange={e=>setEvidence(e.target.value)}/></label>
   <button onClick={()=>submit('request')}>Yêu cầu ngoại lệ</button>
   {selected&&<div><p>Ngoại lệ <code>{selected.id}</code> · {selected.state}</p>
    {selected.state==='REQUESTED'&&<><label>Hiệu lực đến<input type="datetime-local" value={expiry} onChange={e=>setExpiry(e.target.value)}/></label><button onClick={()=>submit('approve')}>Phê duyệt</button><button onClick={()=>submit('reject')}>Từ chối</button></>}
    {(selected.state==='APPROVED'||selected.state==='EXPIRED')&&<button onClick={()=>submit('revoke')}>Thu hồi ngoại lệ</button>}
   </div>}
  </fieldset>
  {uncertain&&<button disabled={busy} onClick={()=>submit(pending.current?.kind??'revoke')}>Thử lại đúng lệnh cũ</button>}
  <p role="status">{status}</p>
 </section>;
}
