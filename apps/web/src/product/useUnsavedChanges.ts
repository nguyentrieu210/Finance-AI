import {useEffect,useRef} from 'react';

const guards=new Map<symbol,{active:()=>boolean;notice:()=>string|undefined}>();
const approvedEvents=new WeakSet<Event>();
const prompt='Thông tin mới nhập chưa được lưu. Rời màn hình sẽ mất các thay đổi này. Bạn có muốn rời đi?';
let lastLocation='';
let lastHistoryState:unknown=null;
const currentLocation=()=>window.location.pathname+window.location.search+window.location.hash;
const hasChanges=()=>Array.from(guards.values()).some(guard=>guard.active());
const exitNotice=()=>Array.from(guards.values()).find(guard=>guard.active()&&guard.notice())?.notice()??prompt;
function beforeUnload(event:BeforeUnloadEvent){if(hasChanges()){event.preventDefault();event.returnValue='';}}
/** Window popstate listeners run at-target; the router must check before updating React. */
export function acceptPopState(event:PopStateEvent):boolean{
 const target=currentLocation();
 if(!approvedEvents.has(event)&&target!==lastLocation&&hasChanges()&&!window.confirm(exitNotice())){
  history.pushState(lastHistoryState,'',lastLocation);
  event.stopImmediatePropagation();
  return false;
 }
 lastLocation=target;lastHistoryState=history.state;
 return true;
}

/** Keep form data in memory; never persist financial fields in browser storage. */
export function useUnsavedChanges(dirty:boolean,notice?:string){
 const value=useRef({dirty,notice});value.current={dirty,notice};
 useEffect(()=>{
  const key=Symbol('unsaved-form');
  if(!guards.size){lastLocation=currentLocation();lastHistoryState=history.state;window.addEventListener('beforeunload',beforeUnload);}
  guards.set(key,{active:()=>value.current.dirty,notice:()=>value.current.notice});
  return()=>{guards.delete(key);if(!guards.size){window.removeEventListener('beforeunload',beforeUnload);}};
 },[]);
}

export function navigateWithGuard(to:string):boolean{
 const target=new URL(to,window.location.origin);
 if(!to.startsWith('/')||target.origin!==window.location.origin)return false;
 const next=target.pathname+target.search+target.hash;
 if(next===currentLocation())return true;
 if(hasChanges()&&!window.confirm(exitNotice()))return false;
 const state=/^\/dossiers\/(new|[0-9a-f-]{36})$/i.test(target.pathname)?{financeWizardKey:crypto.randomUUID(),...(target.pathname==='/dossiers/new'?{financeWizardOrigin:'create'}:{})}:null;
 history.pushState(state,'',next);
 lastLocation=next;lastHistoryState=history.state;
 const event=new PopStateEvent('popstate');approvedEvents.add(event);window.dispatchEvent(event);
 return true;
}

/** Check before replacing the current draft identity within the same screen. */
export function confirmDiscardChanges(notice?:string):boolean{
 return !hasChanges()||window.confirm(notice??exitNotice());
}

/** A verified creation receipt replaces this wizard's address, retaining its React identity.
 * This is not a leave action: the caller already handles changing draft data before creation.
 * Keep router state and the back-navigation guard synchronized with the new address.
 */
export function replaceDossierLocation(to:string,wizardKey:string):boolean{
 const target=new URL(to,window.location.origin),uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
 if(target.origin!==window.location.origin||!new RegExp('^/dossiers/'+uuid+'$','i').test(target.pathname)||!new RegExp('^/dossiers/(new|'+uuid+')$','i').test(window.location.pathname))return false;
 const next=target.pathname+target.search+target.hash;
 if(next===currentLocation()&&history.state?.financeWizardKey===wizardKey&&history.state?.financeWizardOrigin==='create')return true;
 history.replaceState({...history.state,financeWizardKey:wizardKey,financeWizardOrigin:'create'},'',next);
 lastLocation=next;lastHistoryState=history.state;
 const event=new PopStateEvent('popstate');approvedEvents.add(event);window.dispatchEvent(event);
 return true;
}
