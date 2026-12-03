import {createContext,useCallback,useContext,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {DockviewReact,type DockviewApi,type DockviewReadyEvent,type IDockviewPanelHeaderProps,type IDockviewPanelProps} from 'dockview-react';
import {Button as ArcoButton} from '@arco-design/web-react';
import {IconClose} from '@arco-design/web-react/icon';
import {breadcrumbs} from './routes';
import {navigateWithGuard} from './useUnsavedChanges';

type Tab={id:string;route:string;wizardKey?:string;title:string};
type DockContextValue={activeId:string|undefined;content:ReactNode;close:(id:string)=>void};
const DockContext=createContext<DockContextValue>({activeId:undefined,content:null,close:()=>{}});
const baseTitle=(route:string)=>breadcrumbs(route).at(-1)?.title??'Chức năng';
function titleFor(route:string,tabs:Iterable<Tab>,except?:string){
 const base=baseTitle(route),used=new Set(Array.from(tabs).filter(t=>t.id!==except).map(t=>t.title));
 if(!used.has(base))return base;
 let n=2;while(used.has(base+' · '+n))n++;
 return base+' · '+n;
}
function RoutePane({api}:IDockviewPanelProps){
 const {activeId,content}=useContext(DockContext);
 // Only one business renderer is active. Existing pages deliberately rely on
 // browser route/history and the global unsaved-form guard. Never mount hidden
 // mutation-capable forms, nor keep financial drafts in browser storage.
 return <div className="nv-dock-route">{activeId===api.id?content:null}</div>;
}
function FinanceTab({api}:IDockviewPanelHeaderProps){
 const {close}=useContext(DockContext);
 return <span className="nv-dock-tab">
  <span className="nv-dock-title" title={api.title}>{api.title}</span>
  {api.id!=='home'&&<ArcoButton type="text" size="mini" htmlType="button" className="nv-dock-close" title={'Đóng '+api.title} aria-label={'Đóng '+api.title}
    onPointerDown={event=>event.stopPropagation()} onClick={event=>{event.stopPropagation();close(api.id)}}><IconClose aria-hidden="true"/></ArcoButton>}
 </span>;
}
const components={route:RoutePane};
const theme={name:'namviet',className:'dockview-theme-namviet'};
const home:Tab={id:'home',route:'/',title:'Tổng quan'};
export function FinanceDock({location,wizardKey,children,allowed}:{location:string;wizardKey?:string;children:ReactNode;allowed:(route:string)=>boolean}){
 const [dock,setDock]=useState<DockviewApi>();
 const [activeId,setActiveId]=useState<string>();
 const tabs=useRef(new Map<string,Tab>([['home',home]]));
 const nextId=useRef(0),active=useRef<string>('home'),syncing=useRef(false);
 const current=useRef({location,wizardKey,allowed});
 current.current={location,wizardKey,allowed};
 const onReady=useCallback((event:DockviewReadyEvent)=>setDock(event.api),[]);
 const withSync=useCallback((fn:()=>void)=>{const before=syncing.current;syncing.current=true;try{fn()}finally{syncing.current=before}},[]);
 useLayoutEffect(()=>{
  if(!dock)return;
  const subscription=dock.onDidActivePanelChange(({panel})=>{
   if(syncing.current||!panel||panel.id===active.current)return;
   const tab=tabs.current.get(panel.id);
   if(!tab||!current.current.allowed(tab.route)||!navigateWithGuard(tab.route)){
    withSync(()=>dock.getPanel(active.current)?.api.setActive());
   }
  });
  return()=>subscription.dispose();
 },[dock,withSync]);
 useLayoutEffect(()=>{
  if(!dock)return;
  withSync(()=>{
   if(!dock.getPanel('home'))dock.addPanel({id:'home',component:'route',title:home.title,renderer:'always'});
   let tab=Array.from(tabs.current.values()).find(t=>t.route===location);
   // Creation receipt replaces the wizard URL in place; preserve its tab and
   // React identity when /new becomes the verified dossier UUID.
   if(!tab&&wizardKey)tab=Array.from(tabs.current.values()).find(t=>t.wizardKey===wizardKey);
   if(!tab){
    const id='route-'+(++nextId.current);
    tab={id,route:location,wizardKey,title:titleFor(location,tabs.current.values())};
    tabs.current.set(id,tab);
   }else if(tab.route!==location||tab.wizardKey!==wizardKey){
    tab={...tab,route:location,wizardKey,title:titleFor(location,tabs.current.values(),tab.id)};
    tabs.current.set(tab.id,tab);
   }
   // Do not restore or display stale tabs outside the refreshed account scope.
   for(const [id,t] of tabs.current){
    if(id!=='home'&&id!==tab.id&&!allowed(t.route)){
     const panel=dock.getPanel(id);if(panel)dock.removePanel(panel);
     tabs.current.delete(id);
    }
   }
   let panel=dock.getPanel(tab.id);
   if(!panel)panel=dock.addPanel({id:tab.id,component:'route',title:tab.title,renderer:'always',position:{referencePanel:'home',direction:'within'}});
   else if(panel.title!==tab.title)panel.api.setTitle(tab.title);
   active.current=tab.id;
   panel.api.setActive();
   setActiveId(tab.id);
  });
 },[dock,location,wizardKey,allowed,withSync]);
 const close=useCallback((id:string)=>{
  if(!dock||id==='home')return;
  const panel=dock.getPanel(id);if(!panel)return;
  if(active.current===id){
   const others=Array.from(tabs.current.values()).filter(t=>t.id!==id&&current.current.allowed(t.route));
   const before=others.at(-1)??home;
   if(!navigateWithGuard(before.route))return;
  }
  withSync(()=>{dock.removePanel(panel);tabs.current.delete(id)});
 },[dock,withSync]);
 // Avoid putting new route content in the old panel even for a single render.
 const entry=activeId?tabs.current.get(activeId):undefined;
 const renderId=entry&&(entry.route===location||(wizardKey&&entry.wizardKey===wizardKey))?activeId:undefined;
 return <DockContext.Provider value={{activeId:renderId,content:children,close}}>
  <div className="nv-dock-host">
   <DockviewReact components={components} defaultTabComponent={FinanceTab} onReady={onReady} theme={theme}
    disableDnd disableFloatingGroups proportionalLayout={false} singleTabMode="default"/>
  </div>
 </DockContext.Provider>;
}
