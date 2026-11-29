import {useRef,useState} from 'react';
import {ApiError,message,sessionApi} from './sessionApi';
type Request={path:string;version?:string;key:string;body?:string};
/** One user-confirmed command; retry retains the exact request and aggregate version. */
export function useFinanceCommand(){
 const pending=useRef<Request|undefined>(undefined),active=useRef(false);
 const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 async function send<T>(path:string,body:unknown,version?:string):Promise<{data:T;version:string|null}|undefined>{
  if(active.current)return;
  active.current=true;setBusy(true);setError('');setNotice('');
  const p=pending.current??{path,version,key:crypto.randomUUID(),body:body===undefined?undefined:JSON.stringify(body)};
  pending.current=p;
  try{const r=await sessionApi<T>(p.path,{method:'POST',headers:{'Idempotency-Key':p.key,...(p.version?{'If-Finance-Version':p.version}:{})},body:p.body});pending.current=undefined;setUncertain(false);setNotice('Đã nhận biên nhận từ máy chủ.');return r}
  catch(e){const unknown=!(e instanceof ApiError)||e.status>=500||e.status===429;setUncertain(unknown);if(!unknown)pending.current=undefined;setError(message(e)+(unknown?' — chưa rõ kết quả; thử lại cùng yêu cầu.':''));return undefined}
  finally{active.current=false;setBusy(false)}
 }
 return {send,busy,uncertain,error,notice};
}
