import {Select} from '../ui-kit';
import {useEffect,useRef,useState} from 'react';
import type {components} from '../generated/api';
import {Button} from './Controls';
import {RevisionForm} from '../features/workflow/RevisionForm';
type D=components['schemas']['Dossier'];
type Kind=D['kind'];
type RuntimeType={id:string;code:string;name:string;kind:Kind;version:number;active:boolean;compatible:boolean};
type Page={items:D[];next_cursor?:string};
type Metric={name:string;value:string;unit:string;as_of:string};
const kinds:Record<Kind,string>={PAYMENT:'Thanh toán',ADVANCE:'Tạm ứng',SETTLEMENT:'Quyết toán tạm ứng'};
const states:Record<D['status'],string>={DRAFT:'Nháp',PROCESSING:'Đang xử lý',NEEDS_INPUT:'Cần bổ sung',REVIEWABLE:'Chờ kiểm tra',READY:'Sẵn sàng',EXPORTED:'Đã xuất',HANDED_OFF:'Đã bàn giao',ACCOUNTING_REVIEW:'Kế toán kiểm soát',ACCEPTED:'Đã tiếp nhận',RETURNED:'Trả lại',CANCELLED:'Đã hủy'};
const valid=(s:string):s is Kind=>Object.hasOwn(kinds,s);
async function api<T>(path:string,init:RequestInit={}):Promise<T>{
 const r=await fetch(path,{...init,credentials:'same-origin',cache:'no-store',redirect:'error'});
 if(!r.ok)throw Error(r.status===401?'Phiên đăng nhập hết hạn.':r.status===403?'Bạn chưa được cấp quyền nghiệp vụ.':'Yêu cầu không thành công ('+r.status+').');
 return await r.json() as T;
}
function go(path:string){history.pushState(null,'',path);window.dispatchEvent(new PopStateEvent('popstate'))}
function date(s:string){const d=new Date(s);return Number.isNaN(d.valueOf())?'—':d.toLocaleString('vi-VN')}
function useRead<T>(url:string){
 const [data,setData]=useState<T>(),[error,setError]=useState(''),[busy,setBusy]=useState(true),[reload,setReload]=useState(0);
 useEffect(()=>{const c=new AbortController();setData(undefined);setError('');setBusy(true);
 void api<T>(url,{signal:c.signal}).then(v=>{if(!c.signal.aborted)setData(v)}).catch(e=>{if(!c.signal.aborted)setError((e as Error).message)}).finally(()=>{if(!c.signal.aborted)setBusy(false)});
 return()=>c.abort()},[url,reload]);
 return {data,error,busy,refresh:()=>setReload(v=>v+1)};
}
function Notice({error,busy}:{error:string;busy:boolean}){return error?<p role="alert" className="nv-org-error">{error}</p>:busy?<p role="status">Đang tải…</p>:null}
export function DossierList({initialKind='',compact=false}:{initialKind?:string;compact?:boolean}){
 const [kind,setKind]=useState(initialKind),[status,setStatus]=useState(''),[cursor,setCursor]=useState(''),[back,setBack]=useState<string[]>([]);
 const q=new URLSearchParams({limit:compact?'10':'50'});if(valid(kind))q.set('kind',kind);if(status)q.set('status',status);if(cursor)q.set('cursor',cursor);
 const r=useRead<Page>('/v1/dossiers?'+q);const reset=()=>{setCursor('');setBack([])};
 return <section className="nv-card nv-panel"><div className="nv-row nv-filters">{compact?<strong>Hồ sơ của tôi</strong>:<><label>Loại<Select value={kind} onChange={e=>{setKind(e.target.value);reset()}}><option value="">Tất cả</option>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label><label>Trạng thái<Select value={status} onChange={e=>{setStatus(e.target.value);reset()}}><option value="">Tất cả</option>{Object.entries(states).map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label></>}<Button disabled={r.busy} onClick={r.refresh}>Làm mới</Button><Button variant="primary" onClick={()=>go('/dossiers/new'+(valid(kind)?'?kind='+kind:''))}>＋ Tạo hồ sơ</Button></div>
 <Notice error={r.error} busy={r.busy}/>{r.data&&!r.busy&&<><div className="nv-table"><table><thead><tr>{['Mã hồ sơ','Loại','Trạng thái','Revision','Cập nhật'].map(v=><th key={v}>{v}</th>)}</tr></thead><tbody>{r.data.items.map(d=><tr key={d.id}><td><Button onClick={()=>go('/dossiers/'+d.id)}>{d.code}</Button></td><td>{kinds[d.kind]}</td><td>{states[d.status]}</td><td>{d.revision}</td><td>{date(d.updated_at)}</td></tr>)}{!r.data.items.length&&<tr><td colSpan={5}>Không có hồ sơ phù hợp.</td></tr>}</tbody></table></div><div className="nv-row"><Button disabled={!back.length} onClick={()=>{setCursor(back.at(-1)||'');setBack(v=>v.slice(0,-1))}}>Trang trước</Button><Button disabled={!r.data.next_cursor} onClick={()=>{const next=r.data?.next_cursor;if(next){setBack(v=>[...v,cursor]);setCursor(next)}}}>Trang sau</Button></div></>}</section>
}
export function DossierCreate({initialKind}:{initialKind:string}){
 const [kind,setKind]=useState<Kind>(valid(initialKind)?initialKind:'PAYMENT'),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [typeId,setTypeId]=useState('');
 const catalog=useRead<{items:RuntimeType[]}>('/product-api/dossier-types/runtime');
 const choices=(catalog.data?.items??[]).filter(t=>t.kind===kind&&t.active&&t.compatible);
 const pending=useRef<{kind:Kind;key:string;type_id?:string}|null>(null),running=useRef(false),mounted=useRef(true);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
 async function save(){if(running.current)return;running.current=true;setBusy(true);setError('');
 const cmd=pending.current??(pending.current={kind,key:crypto.randomUUID(),type_id:typeId||undefined});
 try{const d=await api<D>('/product-api/dossiers',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':cmd.key},body:JSON.stringify({kind:cmd.kind,type_id:cmd.type_id})});if(!/^[0-9a-f-]{36}$/i.test(d.id))throw Error('Phản hồi không hợp lệ.');pending.current=null;if(mounted.current)go('/dossiers/'+d.id)}
 catch(e){if(mounted.current)setError((e as Error).message+' Thử lại cùng yêu cầu; nếu rời trang, kiểm tra danh sách trước khi tạo mới.')}
 finally{running.current=false;if(mounted.current)setBusy(false)}}
 return <section className="nv-card nv-panel"><form onSubmit={e=>{e.preventDefault();void save()}}><fieldset disabled={busy||!!pending.current}><legend>Loại hồ sơ</legend><div className="nv-kinds">{Object.entries(kinds).map(([k,v])=><button key={k} type="button" className={'nv-choice '+(k===kind?'chosen':'')} aria-pressed={k===kind} onClick={()=>{if(valid(k)){setKind(k);setTypeId('')}}}>{v}</button>)}</div><label>Loại nghiệp vụ<Select value={typeId} onChange={e=>setTypeId(e.target.value)}><option value="">Loại giao dịch chuẩn</option>{choices.map(t=><option key={t.id} value={t.id}>{t.code} · {t.name} (v{t.version})</option>)}</Select></label><Notice error={catalog.error} busy={catalog.busy}/></fieldset><p>Hồ sơ thuộc công ty của phiên đăng nhập. Tạo bản nháp không phát sinh thanh toán.</p>{error&&<p role="alert" className="nv-org-error">{error}</p>}<div className="nv-row"><Button disabled={busy} onClick={()=>go('/dossiers')}>Quay lại</Button><Button type="submit" variant="primary" disabled={busy||(!pending.current&&!!typeId&&!choices.some(t=>t.id===typeId))}>{busy?'Đang lưu…':pending.current?'Thử lại cùng yêu cầu':'Tạo bản nháp'}</Button></div></form></section>
}
export function DossierDetail({id}:{id:string}){
 const r=useRead<D>('/v1/dossiers/'+encodeURIComponent(id));const d=r.data;
 return <section className="nv-card nv-panel"><div className="nv-row"><Button onClick={()=>go('/dossiers')}>← Hồ sơ của tôi</Button><Button disabled={r.busy} onClick={r.refresh}>Làm mới</Button></div><Notice error={r.error} busy={r.busy}/>{d&&!r.busy&&<><div className="nv-table"><table><tbody>{[['Mã hồ sơ',d.code],['Loại',kinds[d.kind]],['Trạng thái',states[d.status]],['Revision',d.revision],['Cập nhật',date(d.updated_at)]].map(([k,v])=><tr key={k}><th>{k}</th><td>{v}</td></tr>)}</tbody></table></div><RevisionForm key={d.id+':'+d.version} session dossierId={d.id} version={d.version} readOnly={d.status!=='DRAFT'} onSaved={r.refresh}/><DossierEvidence key={d.id+':'+d.version} id={d.id}/><p>Tải chứng từ mới và chuyển bước xử lý chưa được kết nối tại đây.</p></>}</section>
}
export function DossierDashboard(){
 const r=useRead<{items:Metric[]}>('/v1/dashboard?limit=100');
 const labels=[['dossiers.total','Tổng hồ sơ của tôi'],['dossiers.draft','Nháp'],['dossiers.needs_input','Cần bổ sung'],['dossiers.accounting_review','Kế toán kiểm soát'],['dossiers.handed_off','Đang ở trạng thái bàn giao'],['dossiers.accepted_current','Đã tiếp nhận']];
 return <><div className="nv-row"><Button disabled={r.busy} onClick={r.refresh}>Làm mới số liệu</Button></div><Notice error={r.error} busy={r.busy}/>{r.data&&!r.busy&&<div className="nv-metrics">{labels.map(([key,label])=>{const m=r.data?.items.find(v=>v.name===key&&v.unit==='case');return <div className="nv-card nv-metric" key={key}><span>{label}</span><strong>{m?.value??'—'}</strong><small>{m?date(m.as_of):'Chưa có số liệu'}</small></div>})}</div>}<DossierList compact/></>
}

type Requirement={id:string;requirement:string;state:string;clause_id:string;evidence_ids:string[]};
type ListPage<T>={items:T[];next_cursor?:string};
function EvidencePage<T extends {id:string}>({path,columns,render}:{path:string;columns:string[];render:(row:T)=>string[]}){
 const [cursor,setCursor]=useState(''),[history,setHistory]=useState<string[]>([]);
 const query=new URLSearchParams({limit:'50'});if(cursor)query.set('cursor',cursor);
 const r=useRead<ListPage<T>>(path+'?'+query);
 return <><div className="nv-row"><Button disabled={r.busy} onClick={r.refresh}>Làm mới</Button></div><Notice error={r.error} busy={r.busy}/>{r.data&&!r.busy&&<><div className="nv-table"><table><thead><tr>{columns.map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{r.data.items.map(row=><tr key={row.id}>{render(row).map((value,i)=><td key={i}>{value}</td>)}</tr>)}{!r.data.items.length&&<tr><td colSpan={columns.length}>Chưa có dữ liệu được ghi nhận.</td></tr>}</tbody></table></div><div className="nv-row"><Button disabled={!history.length} onClick={()=>{setCursor(history.at(-1)||'');setHistory(v=>v.slice(0,-1))}}>Trang trước</Button><Button disabled={!r.data.next_cursor} onClick={()=>{const next=r.data?.next_cursor;if(next){setHistory(v=>[...v,cursor]);setCursor(next)}}}>Trang sau</Button></div></>}</>;
}
type TypeRequirement={key:string;label:string;categories:string[];mode:'any'|'all';minimum:number;condition:{field:string;equals:string|boolean}|null;outcome:string;severity:string;detail:string;evidence:string[]};
export function TypeRequirements({id}:{id:string}){
 const r=useRead<{items:TypeRequirement[];preview_only:boolean;version:number;preflight_matches:boolean}>('/product-api/dossiers/'+encodeURIComponent(id)+'/type-requirements');
 const labels:Record<string,string>={PASS:'Đủ tệp hiện diện',FAIL:'Còn thiếu',UNKNOWN:'Chưa xác định',NOT_APPLICABLE:'Không áp dụng'};
 const items=r.data?.items??[];
 return <details open><summary>Yêu cầu chứng từ riêng theo nghiệp vụ</summary>
  <div className="nv-row"><Button disabled={r.busy} onClick={r.refresh}>Kiểm tra lại danh mục</Button></div>
  <Notice error={r.error} busy={r.busy}/>
  {r.data&&<><p>{r.data.preflight_matches?'Danh mục trùng lần Preflight hiện hành.':'Đánh giá hiện tại; chưa thay thế kết quả Preflight.'} Tệp hiện diện không đồng nghĩa nội dung đã được xác minh.</p>
  {items.length?<div className="nv-table"><table><thead><tr><th>Yêu cầu</th><th>Loại chứng từ</th><th>Điều kiện</th><th>Kết quả</th><th>Tệp ghi nhận</th></tr></thead><tbody>{items.map(x=><tr key={x.key}><td>{x.label} · {x.severity==='BLOCK'?'Bắt buộc':'Tùy chọn'}</td><td>{x.categories.join(x.mode==='any'?' hoặc ':' và ')} · {x.minimum} {x.mode==='all'?'mỗi loại':'tối thiểu'}</td><td>{x.condition?x.condition.field+' = '+String(x.condition.equals):'Luôn áp dụng'}</td><td>{labels[x.outcome]??x.outcome}</td><td>{x.evidence.length}</td></tr>)}</tbody></table></div>:<p>Không có quy tắc bổ sung; vẫn phải đáp ứng chính sách chung.</p>}</>}
 </details>
}
export function VerifiedCalculation({id}:{id:string}){
 const r=useRead<{check_id:string|null;version:number|null;blocked:boolean|null;same_version:boolean;point_in_time:boolean;calculation:Record<string,unknown>|null}>('/product-api/dossiers/'+encodeURIComponent(id)+'/calculation');
 const names:Record<string,string>={reserved_amount:'Số giữ hạn mức',payable_cap:'Hạn mức tại lần kiểm tra',approval_amount:'Giá trị xét duyệt',settlement_requested:'Tổng đề nghị quyết toán',advance_applied:'Cấn trừ tạm ứng',extra_payment_proposed:'Đề xuất chi thêm',advance_available_before:'Tạm ứng khả dụng trước quyết toán',advance_outstanding_if_applied:'Dư nợ nếu cấn trừ được xác nhận',refund_due:'Hoàn ứng'};
 const calc=r.data?.calculation;
 return <details open><summary>Đối chiếu tài chính đã xác minh</summary><div className="nv-row"><Button disabled={r.busy} onClick={r.refresh}>Tải kết quả kiểm tra</Button></div><Notice error={r.error} busy={r.busy}/>
 {r.data&&<><p>{r.data.same_version?'Kết quả cùng phiên bản hồ sơ.':'Kết quả lịch sử, không phải số dư hiện tại.'} {r.data.blocked?'Preflight còn bị chặn.':''} Không ghi nhận thực chi hoặc hoàn ứng.</p>
 {calc?<div className="nv-table"><table><tbody>{Object.entries(names).filter(([k])=>k in calc).map(([k,label])=><tr key={k}><th>{label}</th><td>{calc[k]===null?'Chưa đủ căn cứ xác minh':String(calc[k])+' '+String(calc.currency)}</td></tr>)}</tbody></table></div>:<p>Chưa có phép tính gắn với lần kiểm tra này.</p>}</>}
 </details>
}
function DossierEvidence({id}:{id:string}){
 const path='/product-api/dossiers/'+encodeURIComponent(id);
 return <div className="space-y-2"><VerifiedCalculation id={id}/><TypeRequirements id={id}/><details><summary>Chứng từ đã ghi nhận</summary><EvidencePage<components['schemas']['Document']> path={path+'/documents'} columns={['Tên tệp','Loại','Trạng thái','Revision']} render={d=>[d.file_name,d.kind,d.state,String(d.revision)]}/></details><details><summary>Yêu cầu chứng từ theo lần kiểm tra</summary><p>Danh sách rỗng không có nghĩa là đã đủ chứng từ. Kết quả phụ thuộc chính sách và lần kiểm tra hiện hành.</p><EvidencePage<Requirement> path={path+'/requirements'} columns={['Yêu cầu','Kết quả','Số bằng chứng']} render={r=>[r.requirement,r.state,String(r.evidence_ids.length)]}/></details></div>;
}
