import {useEffect,useRef,useState} from 'react';
type Receipt={id:string;review_id:string;expires_at:string;state:'STARTED'|'STOPPED'|'EXPIRED';seconds:number|null};
export function ReviewWorkSession({review,credential}:{review:string;credential:string}){
 const [session,setSession]=useState<Receipt>(),[busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[status,setStatus]=useState('');
 const pending=useRef<{id:string;operation:'START'|'STOP'}|null>(null),active=useRef(false),abort=useRef<AbortController|null>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);
 async function send(operation:'START'|'STOP'){
  if(active.current||!credential)return;
  if(!pending.current){
   if(operation==='STOP'&&!session)return;
   pending.current={id:operation==='START'?crypto.randomUUID():session!.id,operation};
  }
  const cmd=pending.current;active.current=true;setBusy(true);setUncertain(true);
  const c=new AbortController();abort.current=c;
  try{
   const response=await fetch('/__diagnostics/reviews/'+encodeURIComponent(review)+'/work-session',{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify({session_id:cmd.id,operation:cmd.operation}),signal:c.signal,cache:'no-store',credentials:'omit',redirect:'error'});
   if(!response.ok){if(response.status<500&&response.status!==429){pending.current=null;setUncertain(false);}throw new Error('HTTP '+response.status);}
   const value=await response.json() as Receipt;
   if(value.id!==cmd.id||value.review_id!==review||!['STARTED','STOPPED','EXPIRED'].includes(value.state))throw new Error('Biên nhận không hợp lệ');
   if(c.signal.aborted)return;
   setSession(value);pending.current=null;setUncertain(false);
   setStatus(value.state==='STOPPED'?(value.seconds===null?'Phiên không đủ điều kiện đo.':'Ghi nhận '+value.seconds+' giây khai báo.'):value.state==='EXPIRED'?'Phiên hết hạn, không tính thời gian.':'Phiên mở đến '+value.expires_at);
  }catch(e){if(!c.signal.aborted)setStatus(e instanceof Error?e.message:'Lỗi kết nối');}
  finally{active.current=false;if(!c.signal.aborted)setBusy(false);}
 }
 return <section><h3>Phiên làm việc khai báo</h3><p>Bắt đầu khi xử lý và dừng trước khi chuyển hồ sơ. Tối đa 15 phút/phiên. Không tự theo dõi hoạt động thiết bị; phiên bỏ dở không được tính.</p>
 <button disabled={busy||uncertain||session?.state==='STARTED'} onClick={()=>void send('START')}>Bắt đầu phiên</button>
 <button disabled={busy||uncertain||session?.state!=='STARTED'} onClick={()=>void send('STOP')}>Dừng phiên</button>
 {uncertain&&<button disabled={busy} onClick={()=>void send(pending.current?.operation??'STOP')}>Thử lại đúng lệnh</button>}<p role="status">{status}</p></section>;
}
