import { useEffect, useRef, useState } from 'react';

type Snapshot = {id:string;revision_id:string;revision_number:number;policy_id:string|null;check_run_id:string|null;form_version_id:string|null;template_version_id:string|null;manifest_sha256:string;sealed_at:string;current_revision:boolean;sealed_form_available:boolean};
type SealedForm = {snapshot_id:string;revision_id:string;form_version_id:string;schema_hash:string;schema:{version:number;fields:{key:string;label?:string;type:string;required:boolean;required_when_visible:boolean;visible_if?:{field:string;equals:unknown};source_path?:string}[]}};
export function SnapshotHistory({dossierId,token}:{dossierId:string;token:string}){
  const [rows,setRows]=useState<Snapshot[]>([]);
  const [form,setForm]=useState<SealedForm|null>(null);
  const [cursor,setCursor]=useState<string|null>(null);
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>request.current?.abort(),[]);
  const base='/__diagnostics/dossiers/'+encodeURIComponent(dossierId)+'/snapshots';
  async function run<T>(path:string,receive:(data:T)=>void){
    if(busy||!token)return;
    const controller=new AbortController();request.current?.abort();request.current=controller;
    setBusy(true);setStatus('');
    try{
      const r=await fetch(path,{headers:{Authorization:'Bearer '+token},credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
      if(!r.ok)throw new Error('HTTP '+r.status);
      const data=await r.json() as T;
      if(!controller.signal.aborted)receive(data);
    }catch(e){if(!controller.signal.aborted)setStatus(e instanceof Error?e.message:'Không tải được lịch sử.');}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  function load(after?:string){
    setForm(null);
    const query=new URLSearchParams({limit:'30'});if(after)query.set('after',after);
    void run<Snapshot[]>(base+'?'+query,data=>{
      if(!Array.isArray(data))throw new Error('Lịch sử không hợp lệ.');
      setRows(data);setCursor(data.length===30?data[29].id:null);
      setStatus(data.length?'Lịch sử đã đóng dấu, không thay đổi theo chính sách hiện tại.':'Không có bản đóng dấu trong trang này.');
    });
  }
  return <details className="space-y-2">
    <summary>Lịch sử hồ sơ và biểu mẫu đã đóng dấu</summary>
    <div className="flex gap-2"><button disabled={busy} onClick={()=>load()}>Tải lịch sử</button><button disabled={busy||!cursor} onClick={()=>load(cursor??undefined)}>Trang tiếp</button></div>
    {rows.length>0&&<div className="table-wrap"><table><thead><tr><th>Revision</th><th>Thời điểm</th><th>Chính sách</th><th>Manifest</th><th>Biểu mẫu</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}><td>{row.revision_number} {row.current_revision?'(hiện tại)':'(lịch sử)'}</td><td>{row.sealed_at}</td><td>{row.policy_id??'—'}</td><td><code title={row.manifest_sha256}>{row.manifest_sha256.slice(0,16)}…</code></td>
        <td><button disabled={busy||!row.sealed_form_available} onClick={()=>{setForm(null);void run<SealedForm>(base+'/'+encodeURIComponent(row.id)+'/form',data=>{
          if(data.snapshot_id!==row.id||data.revision_id!==row.revision_id||!Array.isArray(data.schema.fields))throw new Error('Biểu mẫu không khớp bản đóng dấu.');
          setForm(data);setStatus('Đã đọc đúng schema lịch sử.');
        });}}>Xem schema gốc</button></td></tr>)}</tbody></table></div>}
    {form&&<div><p>Biểu mẫu v{form.schema.version} · <code>{form.schema_hash}</code></p><div className="table-wrap"><table>
      <thead><tr><th>Trường</th><th>Kiểu</th><th>Bắt buộc</th><th>Điều kiện</th><th>Nguồn</th></tr></thead>
      <tbody>{form.schema.fields.map(f=><tr key={f.key}><td>{f.label??f.key}</td><td>{f.type}</td><td>{f.required?'Có':f.required_when_visible?'Khi hiển thị':'Không'}</td><td>{f.visible_if?JSON.stringify(f.visible_if):'—'}</td><td>{f.source_path??'—'}</td></tr>)}</tbody>
    </table></div></div>}
    <p role="status">{status}</p>
  </details>;
}
