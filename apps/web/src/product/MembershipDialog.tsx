import {Row} from '../ui-kit';
import {Input,Select,Textarea} from '../ui-kit';
import {useEffect,useRef,useState} from 'react';
import {Button} from './Controls';
import type {Member} from './OrganizationAdmin';
import {sessionApi,message,ApiError} from './sessionApi';
import {getRows} from './StaffAdmin';
const roles={ORG_ADMIN:'Quản trị tổ chức',REQUESTER:'Nhân viên lập hồ sơ',ACCOUNTANT:'Kế toán kiểm soát',AUDITOR:'Kiểm toán',FINANCE_APPROVER:'Người phê duyệt',POLICY_ADMIN:'Quản trị chính sách'};
export type MembershipAction={kind:'add'}|{kind:'edit'|'revoke';member:Member};
type Props={action:MembershipAction;members:Member[];actorId:string;close:()=>void;onSaved:()=>void;inviteEnabled:boolean;openRequests:()=>void};
const normalize=(s:string)=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/gi,'d').toLowerCase();
export function MembershipDialog({action,members,actorId,close,onSaved,inviteEnabled,openRequests}:Props){
 const modal=useRef<HTMLDialogElement>(null),lock=useRef(false),cmd=useRef<{key:string;body:string;version:string}|null>(null);
 const [mode,setMode]=useState<'invite'|'existing'>(inviteEnabled?'invite':'existing'),[person,setPerson]=useState<Member|undefined>(action.kind==='add'?undefined:action.member),[search,setSearch]=useState(''),[email,setEmail]=useState(''),[selected,setSelected]=useState<string[]>(action.kind==='add'?[]:[...action.member.roles]),[reason,setReason]=useState(''),[version,setVersion]=useState(''),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const invitation=useRef<{id:string;key:string;email:string;version?:number}|null>(null);
 const invite=action.kind==='add'&&mode==='invite',revoke=action.kind==='revoke';
 const target=person?.id;const own=!!person&&person.subject_id===actorId;
 useEffect(()=>{modal.current?.showModal();return()=>modal.current?.close()},[]);
 useEffect(()=>{if(!target||invite)return;const c=new AbortController();setLoading(true);setVersion('');setError('');sessionApi<Member>('/v1/memberships/'+encodeURIComponent(target),{signal:c.signal}).then(r=>{if(!c.signal.aborted){if(!r.version)throw Error('Thiếu phiên bản thành viên');setPerson(r.data);setSelected(r.data.roles);setVersion(r.version)}}).catch(e=>{if(!c.signal.aborted)setError(message(e))}).finally(()=>{if(!c.signal.aborted)setLoading(false)});return()=>c.abort()},[target,invite]);
 const frozen=busy||uncertain||!!notice;
 const candidates=members.filter(m=>m.subject_id!==actorId&&normalize((m.display_name??'')+' '+(m.email??'')).includes(normalize(search))).slice(0,100);
 const valid=invite?/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())&&email.length<=320:!!person&&!own&&!!version&&!!reason.trim()&&(revoke||selected.length>0);
 async function sendInvite(){
  const p=invitation.current??{id:crypto.randomUUID(),key:crypto.randomUUID(),email:email.trim().toLowerCase()};
  invitation.current=p;
  if(p.version===undefined){
   const result=await sessionApi<{id:string;version:number}>('/v1/organizations/staff/invitations',{method:'POST',headers:{'Idempotency-Key':p.key},body:JSON.stringify({id:p.id,expected_version:null,payload:{email:p.email}})});
   if(result.data.id!==p.id)throw Error('Biên nhận lời mời không hợp lệ');p.version=result.data.version;
  }
  // Reconcile before retrying issue; a lost response must not create another invitation.
  const existing=(await getRows('invitations')).find(x=>x.id===p.id);
  if(!existing)throw Error('Chưa tìm thấy lời mời vừa tạo');
  if(existing.status==='DRAFT')await sessionApi('/v1/organizations/onboarding/invitations/'+p.id+'/issue',{method:'POST',body:JSON.stringify({expected_version:existing.version,issue:true})});
  else if(!['ISSUED','ACCEPTED'].includes(existing.status??''))throw Error('Lời mời không còn hiệu lực');
  setUncertain(false);setNotice('Đã phát hành lời mời. Người nhận cần xác minh email và được phê duyệt. Kiểm tra trạng thái gửi trong Cấu hình nhân sự.');
 }
 async function save(){
  if(lock.current||!valid)return;lock.current=true;setBusy(true);setError('');
  try{
   setUncertain(true);
   if(invite){await sendInvite();return}
   const body=JSON.stringify(revoke?{reason:reason.trim()}:{reason:reason.trim(),roles:[...selected].sort()});
   const c=cmd.current??{key:crypto.randomUUID(),body,version};cmd.current=c;
   if(c.body!==body)throw Error('Nội dung đã thay đổi; hãy mở lại hộp thoại.');
   await sessionApi('/v1/memberships/'+encodeURIComponent(person!.id)+(revoke?'/revoke':''),{method:'POST',headers:{'Idempotency-Key':c.key,'If-Finance-Version':c.version},body:c.body});
   setUncertain(false);onSaved();
  }catch(e){
   // Retain exact command on ambiguous failure; invitation issue is reconciled on retry.
   if(e instanceof ApiError&&e.status<500&&e.status!==429&&!invite){cmd.current=null;setUncertain(false)}
   if(invite&&invitation.current?.version===undefined&&e instanceof ApiError&&e.status<500&&e.status!==429){invitation.current=null;setUncertain(false)}
   setError(e instanceof ApiError&&e.status===409?'Dữ liệu đã thay đổi. Hãy đóng, làm mới rồi thử lại.':message(e))
  }finally{lock.current=false;setBusy(false)}
 }
 return <dialog ref={modal} className="nv-profile-dialog nv-membership-dialog" aria-labelledby="nv-member-dialog-title" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
  <div className="nv-profile-head"><strong id="nv-member-dialog-title">{action.kind==='add'?'Thêm thành viên':revoke?'Thu hồi quyền':'Sửa quyền thành viên'}</strong><Button variant="icon" aria-label="Đóng" disabled={busy} onClick={close}>×</Button></div>
  <form className="nv-profile-body nv-membership-form" onSubmit={e=>{e.preventDefault();void save()}}>
   {action.kind==='add'&&<div className="nv-org-tabs"><Button variant="tab" disabled={frozen||!inviteEnabled} aria-selected={mode==='invite'} onClick={()=>setMode('invite')}>Mời qua email</Button><Button variant="tab" disabled={frozen} aria-selected={mode==='existing'} onClick={()=>setMode('existing')}>Thành viên hiện có</Button></div>}
   {invite?<><label>Email nhân viên<Input autoFocus type="email" required maxLength={320} value={email} disabled={frozen} onChange={e=>setEmail(e.target.value)} placeholder="nhanvien@congty.vn"/></label><p>Nhân viên nhận lời mời, xác minh email và gửi yêu cầu tham gia. Sau khi phê duyệt, quyền lập hồ sơ được cấp mặc định; có thể sửa các vai trò khác trong danh sách thành viên.</p></>:<>
    {action.kind==='add'&&<><label>Tìm nhân viên<Input value={search} disabled={frozen} onChange={e=>setSearch(e.target.value)} placeholder="Nhập họ tên hoặc email"/></label><label>Chọn thành viên<Select required disabled={frozen} value={person?.id??''} onChange={e=>{setPerson(members.find(m=>m.id===e.target.value));setVersion('');setReason('')}}><option value="">Chọn nhân viên</option>{candidates.map(m=><option key={m.id} value={m.id}>{m.display_name||m.email||'Chưa cập nhật tên'}{m.email&&m.display_name?' · '+m.email:''}{m.active?'':' (Ngừng)'}</option>)}</Select></label>{!candidates.length&&<p>Không tìm thấy thành viên. Nếu chưa tham gia, hãy mời qua email.</p>}</>}
    {person&&<div className="nv-member-summary"><strong>{person.display_name||person.email||'Thành viên'}</strong><span>{person.email||'Chưa có email hiển thị'}</span></div>}
    {own?<p role="alert">Không thể tự nâng quyền. Một quản trị viên khác phải cấp quyền cho tài khoản của bạn. Quyền hiện tại: {selected.map(r=>roles[r as keyof typeof roles]||r).join(", ")||"Chưa có"}</p>:revoke?<p>Thu hồi toàn bộ quyền của thành viên này trong công ty.</p>:<fieldset disabled={frozen||loading||!person||own}><legend>Vai trò nghiệp vụ</legend>{Object.entries(roles).map(([id,label])=><label key={id} className="nv-role-option"><Input type="checkbox" checked={selected.includes(id)} onChange={e=>setSelected(v=>e.target.checked?[...v,id]:v.filter(x=>x!==id))}/>{label}</label>)}</fieldset>}
    <p>Phạm vi: công ty hiện tại. Quyền theo phòng ban chưa được thực thi trong nghiệp vụ tài chính.</p><label>Lý do thay đổi<Textarea required maxLength={500} disabled={frozen||own||!person} value={reason} onChange={e=>setReason(e.target.value)} placeholder="Ví dụ: phân công phụ trách hồ sơ"/></label>
   </>}
   {loading&&<p role="status">Đang tải quyền hiện tại…</p>}{error&&<p role="alert" className="nv-org-error">{error}</p>}{notice&&<p role="status">{notice}</p>}{uncertain&&!notice&&<p>Chưa xác nhận kết quả. Thử lại cùng yêu cầu để tránh tạo trùng.</p>}
   <Row ><Button disabled={busy} onClick={close}>Đóng</Button>{notice?<Button variant="primary" onClick={openRequests}>Xem chờ phê duyệt</Button>:<Button variant="primary" type="submit" disabled={!valid||busy||loading}>{busy?'Đang xử lý…':uncertain?'Thử lại':invite?'Gửi lời mời':revoke?'Thu hồi':'Lưu quyền'}</Button>}</Row>
  </form>
 </dialog>
}
