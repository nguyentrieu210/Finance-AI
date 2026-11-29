import {useEffect,useRef,useState} from 'react';
import {Button} from './Controls';

type Item={id:string;code:string;name:string;kind:string;version:number;active:boolean;compatible:boolean;configuration:{description:string;policy_id:string;form_version_id:string|null;workflow_version_id:string|null;template_version_ids:string[];document_rules:unknown[];approval_stages:unknown[]}};
export function DossierTypeActivation(){
 const [items,setItems]=useState<Item[]>([]),[selected,setSelected]=useState<Item>(),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState('');
 const active=useRef<AbortController|null>(null);
 useEffect(()=>()=>{active.current?.abort();active.current=null},[]);
 async function call(task:(signal:AbortSignal)=>Promise<void>){
  if(active.current)return;const controller=new AbortController();active.current=controller;setBusy(true);setError('');
  try{await task(controller.signal)}catch(e){if(!controller.signal.aborted)setError((e as Error).message)}
  finally{if(active.current===controller){active.current=null;setBusy(false)}}
 }
 async function request(path:string,signal:AbortSignal,method='GET'){
  const r=await fetch(path,{method,signal,credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(!r.ok)throw Error(r.status===403?'Chỉ người kiểm duyệt chính sách độc lập được thực hiện.':r.status===409?'Cấu hình không còn phù hợp.':'Yêu cầu không thành công ('+r.status+').');
  return r.json();
 }
 async function load(signal:AbortSignal){
  const page=await request('/product-api/dossier-types/runtime?checker=true',signal) as {items:Item[]};
  if(!signal.aborted){setItems(page.items);setSelected(undefined);setConfirmed(false)}
 }
 useEffect(()=>{void call(load)},[]);
 function activate(){
  const item=selected;if(!item||!confirmed||item.active||!item.compatible)return;
  void call(async signal=>{
   const receipt=await request('/product-api/dossier-types/'+encodeURIComponent(item.id)+'/activate',signal,'POST') as {id:string;activated:boolean};
   if(receipt.id!==item.id||!receipt.activated)throw Error('Biên nhận kích hoạt không hợp lệ.');
   if(!signal.aborted){setMessage('Đã kích hoạt '+item.code+' v'+item.version);await load(signal)}
  })
 }
 return <section className="nv-card nv-panel space-y-2">
  <div className="nv-row"><Button disabled={busy} onClick={()=>void call(load)}>Tải lại danh mục</Button></div>
  {error&&<p role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
  <div className="nv-table"><table><thead><tr><th>Mã</th><th>Tên nghiệp vụ</th><th>Phiên bản</th><th>Trạng thái</th><th/></tr></thead><tbody>{items.map(i=><tr key={i.id}><td>{i.code}</td><td>{i.name}</td><td>{i.version}</td><td>{!i.compatible?'Chưa tương thích':i.active?'Đã kích hoạt':'Chờ xác nhận'}</td><td><Button disabled={busy} onClick={()=>{setSelected(i);setConfirmed(false)}}>Xem cấu hình</Button></td></tr>)}{!items.length&&<tr><td colSpan={5}>Không có loại hồ sơ thuộc phạm vi kiểm duyệt.</td></tr>}</tbody></table></div>
  {selected&&<div className="space-y-2"><strong>{selected.code} · {selected.name} · v{selected.version}</strong><p>{selected.configuration.description}</p>
   <div className="nv-table"><table><tbody>{[['Chính sách',selected.configuration.policy_id],['Biểu mẫu',selected.configuration.form_version_id],['Workflow',selected.configuration.workflow_version_id],['Bộ mẫu theo thứ tự',selected.configuration.template_version_ids.join(' · ')],['Quy tắc chứng từ bổ sung',String(selected.configuration.document_rules.length)],['Cấp phê duyệt bổ sung',String(selected.configuration.approval_stages.length)]].map(([key,value])=><tr key={key}><th>{key}</th><td className="break-all">{value??'Chưa chọn'}</td></tr>)}</tbody></table></div>
   {!selected.compatible?<p role="status">Không thể kích hoạt. Cần chính sách đang hiệu lực, đúng các phiên bản Core đang thực thi và không có quy tắc chứng từ bổ sung hoặc ngưỡng quyết toán chưa được thực thi.</p>:selected.active?<p>Phiên bản đã kích hoạt.</p>:<><label><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Tôi đã đối chiếu đúng phiên bản cấu hình với chính sách đã duyệt.</label><Button variant="primary" disabled={!confirmed||busy} onClick={activate}>Kích hoạt loại hồ sơ</Button></>}
  </div>}
 </section>
}
