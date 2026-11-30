import {navigate} from './DossierPages';
import {Panel,Row,TableFrame,DataGrid,Dialog,Badge,Alert,Icon} from '../ui-kit';
import {Input} from '../ui-kit';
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
 return <Panel className="space-y-2">
  {error&&!selected&&<Alert tone="danger">{error}</Alert>}{message&&<Alert>{message}</Alert>}
  {!busy&&!error&&!items.length&&<Alert tone="warning">Chưa có cấu hình đã lưu đủ điều kiện đưa vào kiểm duyệt. 19 mẫu PL01 nằm ở danh mục cấu hình, chưa phải hồ sơ đã ban hành. <Button onClick={()=>navigate("/admin/settings")}>Mở Cài đặt</Button></Alert>}<DataGrid<Item> rows={items} rowKey={i=>i.id} busy={busy} empty="Không có loại hồ sơ thuộc phạm vi kiểm duyệt." actions={<Button disabled={busy} onClick={()=>void call(load)}><Icon name="refresh"/>Làm mới</Button>} columns={[
   {key:'code',label:'Mã',width:100,cell:i=>i.code,sortValue:i=>i.code,searchValue:i=>i.code},
   {key:'name',label:'Tên nghiệp vụ',width:280,cell:i=>i.name,searchValue:i=>i.name},
   {key:'version',label:'Phiên bản',width:100,cell:i=>i.version},
   {key:'state',label:'Trạng thái',width:150,cell:i=><Badge tone={!i.compatible?'warning':i.active?'success':'info'}>{!i.compatible?'Chưa tương thích':i.active?'Đã kích hoạt':'Chờ xác nhận'}</Badge>},
   {key:'action',label:'Thao tác',width:150,cell:i=><Button disabled={busy} onClick={()=>{setSelected(i);setConfirmed(false)}}>Xem cấu hình</Button>}
  ]}/>
  <Dialog open={!!selected} onClose={()=>{if(!busy){setSelected(undefined);setConfirmed(false)}}} title="Kiểm duyệt cấu hình" size="wide">
  {error&&selected&&<Alert tone="danger">{error}</Alert>}
  {selected&&<div className="space-y-2"><strong>{selected.code} · {selected.name} · v{selected.version}</strong><p>{selected.configuration.description}</p>
   <TableFrame ><table><tbody>{[['Quy định áp dụng',selected.configuration.policy_id?'Đã liên kết':'Chưa chọn'],['Biểu mẫu',selected.configuration.form_version_id?'Đã liên kết':'Chưa chọn'],['Luồng xử lý',selected.configuration.workflow_version_id?'Đã liên kết':'Chưa chọn'],['Mẫu xuất',String(selected.configuration.template_version_ids.length)+' mẫu'],['Quy tắc chứng từ bổ sung',String(selected.configuration.document_rules.length)],['Cấp phê duyệt bổ sung',String(selected.configuration.approval_stages.length)]].map(([key,value])=><tr key={key}><th>{key}</th><td className="break-all">{value??'Chưa chọn'}</td></tr>)}</tbody></table></TableFrame><details className="nv-config-technical"><summary>Mã phiên bản liên kết</summary><pre className="break-all whitespace-pre-wrap text-xs">{JSON.stringify({policy_id:selected.configuration.policy_id,form_version_id:selected.configuration.form_version_id,workflow_version_id:selected.configuration.workflow_version_id,template_version_ids:selected.configuration.template_version_ids},null,2)}</pre></details>
   {!selected.compatible?<p role="status">Không thể kích hoạt. Cần chính sách đang hiệu lực, đúng các phiên bản Core đang thực thi.</p>:selected.active?<p>Phiên bản đã kích hoạt.</p>:<><label><Input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/> Tôi đã đối chiếu đúng phiên bản cấu hình với chính sách đã duyệt.</label><Button variant="primary" disabled={!confirmed||busy} onClick={activate}>Kích hoạt loại hồ sơ</Button></>}
  </div>}</Dialog>
 </Panel>
}
