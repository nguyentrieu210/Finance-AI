import {useEffect,useRef} from 'react';

const guards=new Map<symbol,{active:()=>boolean;notice:()=>string|undefined}>();
const approvedEvents=new WeakSet<Event>();
const prompt='Thông tin mới nhập chưa được lưu. Rời màn hình sẽ mất các thay đổi này. Bạn có muốn rời đi?';
let lastLocation='';
const currentLocation=()=>window.location.pathname+window.location.search+window.location.hash;
const hasChanges=()=>Array.from(guards.values()).some(guard=>guard.active());
const exitNotice=()=>Array.from(guards.values()).find(guard=>guard.active()&&guard.notice())?.notice()??prompt;
function beforeUnload(event:BeforeUnloadEvent){if(hasChanges()){event.preventDefault();event.returnValue='';}}
function onPopState(event:PopStateEvent){
 const target=currentLocation();
 if(!approvedEvents.has(event)&&target!==lastLocation&&hasChanges()&&!window.confirm(exitNotice())){
  history.pushState(null,'',lastLocation);
  event.stopImmediatePropagation();
  return;
 }
 lastLocation=target;
}

/** Keep form data in memory; never persist financial fields in browser storage. */
export function useUnsavedChanges(dirty:boolean,notice?:string){
 const value=useRef({dirty,notice});value.current={dirty,notice};
 useEffect(()=>{
  const key=Symbol('unsaved-form');
  if(!guards.size){lastLocation=currentLocation();window.addEventListener('beforeunload',beforeUnload);window.addEventListener('popstate',onPopState,true);}
  guards.set(key,{active:()=>value.current.dirty,notice:()=>value.current.notice});
  return()=>{guards.delete(key);if(!guards.size){window.removeEventListener('beforeunload',beforeUnload);window.removeEventListener('popstate',onPopState,true);}};
 },[]);
}

export function navigateWithGuard(to:string):boolean{
 const target=new URL(to,window.location.origin);
 if(!to.startsWith('/')||target.origin!==window.location.origin)return false;
 const next=target.pathname+target.search+target.hash;
 if(next!==currentLocation()&&hasChanges()&&!window.confirm(exitNotice()))return false;
 history.pushState(null,'',next);
 lastLocation=next;
 const event=new PopStateEvent('popstate');approvedEvents.add(event);window.dispatchEvent(event);
 return true;
}
