import {useState} from 'react';
import {ApprovalQueue} from './ApprovalQueue';
import {Button} from './Controls';
import {SigningInbox} from './SigningInbox';

const pendingViews=[
 {key:'inbox',label:'Chờ tôi ký',note:'Danh sách nghĩa vụ được giao trực tiếp.'},
 {key:'sent',label:'Hồ sơ tôi trình',note:'Chưa kết nối danh sách hồ sơ trình ký.'},
 {key:'drafts',label:'Bản nháp',note:'Bố trí trường ký hiện chỉ lưu trong bộ nhớ khi xem tài liệu gốc.'},
 {key:'circulating',label:'Đang luân chuyển',note:'Chưa kết nối tiến trình luân chuyển hồ sơ ký.'},
 {key:'returned',label:'Trả lại / từ chối',note:'Chưa kết nối lịch sử hồ sơ ký bị trả lại hoặc từ chối.'},
 {key:'blocked',label:'Bị chặn / quá hạn',note:'Chưa kết nối trạng thái CA, đối soát và SLA.'},
 {key:'completed',label:'Đã hoàn tất',note:'Chưa kết nối kho hồ sơ ký và báo cáo xác thực.'},
 {key:'archive',label:'Lưu trữ',note:'Chưa kết nối kho lưu trữ văn bản đã ký.'},
] as const;
type View='approval'|typeof pendingViews[number]['key'];

export function SigningCenter(){
 const [view,setView]=useState<View>('approval');
 const item=pendingViews.find(p=>p.key===view);
 return <div className="min-w-0 space-y-2">
  <div role="toolbar" aria-label="Nhóm công việc trình ký" className="nv-row flex-wrap">
   <Button variant="tab" aria-pressed={view==='approval'} onClick={()=>setView('approval')}>Phê duyệt tài chính</Button>
   {pendingViews.map(p=><Button key={p.key} variant="tab" aria-pressed={view===p.key} onClick={()=>setView(p.key)}>{p.label}</Button>)}
  </div>
  <div className={view==='approval'?'':'hidden'} aria-hidden={view!=='approval'}>
   <p className="text-xs">Quyết định phê duyệt nội bộ không phải chữ ký điện tử hoặc chữ ký số.</p>
   {/* Preserve pending approval/retry state when changing sections. Existing
       scoped server authorization and idempotency remain authoritative. */}
   <ApprovalQueue/>
  </div>
  {view==='inbox'&&<SigningInbox/>}
  {item&&item.key!=='inbox'&&<section className="nv-card nv-panel space-y-2" aria-label={item.label}>
   <p role="status">{item.note}</p>
   <p className="text-xs">Chưa có số liệu xác thực; không hiển thị số hồ sơ bằng 0 hoặc trạng thái hoàn tất giả.</p>
   {item.key==='drafts'&&<Button onClick={()=>{history.pushState(null,'','/dossiers');dispatchEvent(new PopStateEvent('popstate'))}}>Mở hồ sơ và chứng từ</Button>}
  </section>}
 </div>;
}
