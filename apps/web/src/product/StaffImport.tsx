import {Row,TableFrame} from '../ui-kit';
import {Input,Textarea} from '../ui-kit';
import {useRef,useState} from 'react';
import {Button} from './Controls';
import {parseStaffImport,type ImportedStaff} from './staff-import';
type Pending={id:string;key:string;email:string};
export function StaffImport({existing,onSaved}:{existing:string[];onSaved:()=>Promise<void>}){
 const [text,setText]=useState(''),[emailCol,setEmailCol]=useState(6),[nameCol,setNameCol]=useState(3),[deptCol,setDeptCol]=useState(4),[rows,setRows]=useState<ImportedStaff[]>([]),[checked,setChecked]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
 const queue=useRef<Pending[]>([]),inflight=useRef(false);
 function preview(){
  try{setRows(parseStaffImport(text,emailCol-1,nameCol-1,deptCol-1,existing));setChecked(false);setMessage('Chỉ xem trước dữ liệu; chưa tạo lời mời.')}
  catch(e){setRows([]);setChecked(false);setMessage((e as Error).message)}
 }
 async function save(){
  if(inflight.current||(!checked&&!queue.current.length))return;
  inflight.current=true;setBusy(true);setMessage('');
  if(!queue.current.length)queue.current=rows.filter(r=>!r.issue).map(r=>({id:crypto.randomUUID(),key:crypto.randomUUID(),email:r.email}));
  let count=0;
  try{
   while(queue.current.length){
    const p=queue.current[0];
    const res=await fetch('/v1/organizations/staff/invitations',{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',headers:{'Content-Type':'application/json','Idempotency-Key':p.key},body:JSON.stringify({id:p.id,expected_version:null,payload:{email:p.email}})});
    if(!res.ok)throw Error('Dừng tại lời mời chưa xác nhận ('+res.status+'). Không gửi email.');
    queue.current.shift();count++;
    setRows(old=>old.map(r=>r.email===p.email&&!r.issue?{...r,issue:'Đã tạo nháp'}:r));
   }
   setChecked(false);setText('');setMessage('Đã tạo '+count+' lời mời nháp. Chưa gửi email, chưa cấp membership.');
   await onSaved();
  }catch(e){setMessage((e as Error).message+' Đã xác nhận '+count+' nháp; còn '+queue.current.length+' lệnh chờ.')}
  finally{inflight.current=false;setBusy(false)}
 }
 const locked=busy||queue.current.length>0;
 const valid=rows.filter(r=>!r.issue).length;
 return <details className="space-y-2"><summary>Nhập danh mục email từ Excel</summary>
 <p>Dán các dòng Excel, chọn số thứ tự cột. Mặc định cột 6 là Email, cột 3 họ tên, cột 4 phòng ban. Họ tên và phòng ban chỉ để đối chiếu, không tự gán quyền.</p>
 <fieldset disabled={locked}><Row className="flex-wrap">{[['Email',emailCol,setEmailCol],['Họ tên',nameCol,setNameCol],['Phòng ban',deptCol,setDeptCol]].map(([label,v,change],i)=><label key={i}>{String(label)}<Input type="number" min={i?0:1} max={64} value={Number(v)} onChange={e=>{(change as (v:number)=>void)(Number(e.target.value));setRows([]);setChecked(false)}}/></label>)}</Row>
 <Textarea aria-label="Dữ liệu Excel" maxLength={262144} rows={4} value={text} onChange={e=>{setText(e.target.value);setRows([]);setChecked(false)}}/>
 <Button disabled={!text.trim()} onClick={preview}>Đối chiếu danh sách</Button></fieldset>
 {rows.length>0&&<><p>{rows.length} dòng · {valid} dòng đủ điều kiện tạo nháp.</p><TableFrame ><table><thead><tr><th>Dòng</th><th>Email</th><th>Họ tên</th><th>Phòng ban</th><th>Kết quả</th></tr></thead><tbody>{rows.map(r=><tr key={r.line}><td>{r.line}</td><td>{r.email}</td><td>{r.name}</td><td>{r.department}</td><td>{r.issue||'Hợp lệ để tạo nháp'}</td></tr>)}</tbody></table></TableFrame><label><Input type="checkbox" disabled={locked} checked={checked} onChange={e=>setChecked(e.target.checked)}/> Xác nhận tạo lời mời nháp cho {valid} email hợp lệ (không gửi email).</label></>}
 <Button variant="primary" disabled={busy||(!queue.current.length&&(!checked||!valid))} onClick={()=>void save()}>{queue.current.length?'Thử lại các lệnh chờ':'Tạo lời mời nháp'}</Button>
 {queue.current.length>0&&!busy&&<Button onClick={()=>{queue.current=[];setRows([]);setChecked(false);setMessage('Đã bỏ lệnh chờ; tải lại danh mục để đối soát.');void onSaved()}}>Dừng và đối soát</Button>}
 {message&&<p role="status">{message}</p>}
 </details>
}
