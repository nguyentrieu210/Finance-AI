import {useEffect,useState} from 'react';
import {Button,Row,Panel,TableFrame} from '../ui-kit';
import {message,query,sessionApi} from './sessionApi';
import type {paths} from '../generated/api';

type Page=paths['/v1/signing/inbox']['get']['responses'][200]['content']['application/json'];
const kinds={APPROVAL:'Phê duyệt',ELECTRONIC_SIGNATURE:'Ký điện tử',DIGITAL_SIGNATURE:'Ký số'};
const states={AWAITING_ACTION:'Chờ xử lý',OVERDUE:'Quá hạn',BLOCKED:'Bị chặn',SIGNING_PENDING:'Đang ký',RECONCILIATION_REQUIRED:'Cần đối soát'};

export function SigningInbox(){
 const [page,setPage]=useState<Page>(),[cursor,setCursor]=useState<string>(),[previous,setPrevious]=useState<(string|undefined)[]>([]);
 const [error,setError]=useState(''),[busy,setBusy]=useState(true),[refresh,setRefresh]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  setBusy(true);setError('');setPage(undefined);
  void sessionApi<Page>(query('/v1/signing/inbox',{limit:'50',cursor}),{signal:controller.signal})
   .then(({data})=>{if(!controller.signal.aborted)setPage(data)})
   .catch(e=>{if(!controller.signal.aborted)setError(message(e))})
   .finally(()=>{if(!controller.signal.aborted)setBusy(false)});
  return ()=>controller.abort();
 },[cursor,refresh]);
 return <div className="space-y-2">
  <Row className="flex-wrap"><Button disabled={busy} onClick={()=>setRefresh(x=>x+1)}>Làm mới</Button>
   <Button disabled={busy||!previous.length} onClick={()=>{setCursor(previous[previous.length-1]);setPrevious(p=>p.slice(0,-1))}}>Trang trước</Button>
   <Button disabled={busy||!page?.next_cursor} onClick={()=>{setPrevious(p=>[...p,cursor]);setCursor(page?.next_cursor)}}>Trang sau</Button>
  </Row>
  {busy&&<p role="status">Đang tải nhiệm vụ được giao…</p>}
  {error&&<p role="alert">{error}</p>}
  {page&&<><p className="text-xs">Danh sách nhiệm vụ được giao trực tiếp. Chưa mở thao tác ký hoặc phát hành.</p>
   {page.items.length===0?<p role="status">Không có nhiệm vụ trong trang này.</p>:<TableFrame className="overflow-auto"><table><thead><tr><th>Hồ sơ</th><th>Loại nghĩa vụ</th><th>Trạng thái</th><th>Hạn xử lý</th></tr></thead><tbody>
   {page.items.map(t=><tr key={t.envelope_id+'/'+t.revision_id+'/'+t.obligation_id}><td>{t.title}</td><td>{kinds[t.kind]}</td><td>{states[t.task_state]}</td><td>{t.due_at?new Date(t.due_at).toLocaleString('vi-VN'):'—'}</td></tr>)}
   </tbody></table></TableFrame>}
  </>}
 </div>;
}
