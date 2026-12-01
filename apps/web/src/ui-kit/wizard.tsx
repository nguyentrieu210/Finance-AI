import {useEffect,useLayoutEffect,useId,useRef,useState,type ReactNode,type TransitionEvent,type CSSProperties,type PointerEvent as ReactPointerEvent} from 'react';
import {Button,ChoiceButton,Panel,Toolbar,Badge,cx} from './primitives';
import {Icon,type IconName} from './icons';
export function Stepper({steps,current}:{steps:readonly string[];current:number}){
 return <ol className="nv-wizard-steps" aria-label="Các bước lập hồ sơ">{steps.map((s,i)=><li key={s} aria-current={i===current?'step':undefined} className={cx(i===current&&'nv-wizard-current',i<current&&'nv-wizard-done')}><span className="nv-wizard-step-number">{i<current?<Icon name="check"/>:i+1}</span><span>{s}</span></li>)}</ol>;
}
// Shared motion timings: one short, non-blocking transition with a bounded fallback.
const WIZARD_MOTION_MS=280, WIZARD_SETTLE_MS=WIZARD_MOTION_MS+70;
type MotionPhase='closed'|'opening'|'open'|'closing';
function useReducedMotion(){
 const [reduced,setReduced]=useState(()=>typeof window!=='undefined'&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
 useEffect(()=>{const media=window.matchMedia('(prefers-reduced-motion: reduce)'),update=()=>setReduced(media.matches);update();media.addEventListener('change',update);return()=>media.removeEventListener('change',update)},[]);
 return reduced;
}
/** Intrinsic grid height follows late-loading fields without fixed pixel guesses. */
function useAccordionMotion(open:boolean,reduced:boolean,animateOnMount:boolean){
 const ref=useRef<HTMLDivElement>(null),mounted=useRef(false),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),frame=useRef<number|undefined>(undefined);
 const [expanded,setExpanded]=useState(open&&(!animateOnMount||reduced));
 const [phase,setPhase]=useState<MotionPhase>(open&&(!animateOnMount||reduced)?'open':'closed');
 const finish=()=>{if(timer.current)clearTimeout(timer.current);timer.current=undefined;setPhase(open?'open':'closed')};
 useLayoutEffect(()=>{
  const first=!mounted.current;mounted.current=true;
  if(reduced||(first&&!animateOnMount)){setExpanded(open);setPhase(open?'open':'closed');return}
  if(!open&&first){setExpanded(false);setPhase('closed');return}
  setPhase(open?'opening':'closing');
  const settleLater=()=>{timer.current=setTimeout(()=>setPhase(open?'open':'closed'),WIZARD_SETTLE_MS)};
  if(open){
   // Commit the collapsed grid before starting an entering panel's first frame.
   ref.current?.getBoundingClientRect();
   frame.current=requestAnimationFrame(()=>{setExpanded(true);settleLater()});
  }else{setExpanded(false);settleLater()}
  return()=>{if(frame.current!==undefined)cancelAnimationFrame(frame.current);if(timer.current)clearTimeout(timer.current)};
 },[open,reduced,animateOnMount]);
 const onTransitionEnd=(event:TransitionEvent<HTMLDivElement>)=>{if(event.target===ref.current&&event.propertyName==='grid-template-rows')finish()};
 return {ref,expanded,phase,onTransitionEnd};
}
export function WizardStep({index,title,active,visible=true,complete=false,summary,disabled=false,onOpen,actionLabel='Xem lại',headerAction,children,actions}:{index:number;title:string;active:boolean;visible?:boolean;complete?:boolean;summary?:ReactNode;disabled?:boolean;onOpen?:()=>void;actionLabel?:string;headerAction?:ReactNode;children:ReactNode;actions?:ReactNode}){
 const instance=useId(),heading=useRef<HTMLButtonElement>(null),headingId='dossier-step-'+instance,bodyId=headingId+'-body',open=active&&visible;
 const reduced=useReducedMotion(),presence=useAccordionMotion(visible,reduced,index>0),content=useAccordionMotion(open,reduced,index>0),previousOpen=useRef(open);
 useEffect(()=>{
  if(open&&!previousOpen.current)heading.current?.focus({preventScroll:true});
  previousOpen.current=open;
 },[open]);
 return <div ref={presence.ref} className="nv-accordion-presence" data-expanded={presence.expanded} data-phase={presence.phase} hidden={!visible&&presence.phase==='closed'} inert={!visible} aria-hidden={!visible} onTransitionEnd={presence.onTransitionEnd}>
 <div className="nv-accordion-presence-inner">
 <section className={cx('nv-accordion-step',active&&'nv-accordion-active',complete&&'nv-accordion-complete')} data-wizard-step={index+1}>
  <div className="nv-accordion-head"><h2 className="nv-accordion-heading"><button ref={heading} id={headingId} type="button" className="nv-accordion-toggle" aria-label={'Bước '+(index+1)+': '+title} aria-expanded={open} aria-controls={bodyId} aria-disabled={active||disabled||!onOpen} disabled={disabled&&!active} onClick={()=>{if(!active)onOpen?.()}}>
   <span className="nv-accordion-number" aria-hidden="true">{complete&&!active?<Icon name="check"/>:index+1}</span>
   <span className="nv-accordion-copy"><strong>{title}</strong>{!active&&summary&&<span className="nv-accordion-summary">{summary}</span>}</span>
   {!headerAction&&<span className="nv-accordion-action">{active?'Đang thực hiện':actionLabel}<Icon name="arrowRight" className={active?'rotate-90':undefined}/></span>}
  </button></h2>{headerAction&&<div className="nv-accordion-header-action">{headerAction}</div>}</div>
  <div ref={content.ref} id={bodyId} role="region" aria-labelledby={headingId} aria-hidden={!open} inert={!open} className="nv-accordion-content" data-expanded={content.expanded} data-phase={content.phase} onTransitionEnd={content.onTransitionEnd}>
   <div className="nv-accordion-content-inner"><div className="nv-accordion-body">{children}</div>
   {actions&&<div className="nv-accordion-actions">{actions}</div>}</div>
  </div>
 </section></div></div>;
}
export function WizardLayout({children,summary,actions}:{children:ReactNode;summary:ReactNode;actions?:ReactNode}){
 return <><div className="nv-wizard-grid"><Panel className="nv-wizard-options">{children}</Panel><Panel className="nv-wizard-summary">{summary}</Panel></div>{actions&&<Toolbar className="nv-wizard-actions">{actions}</Toolbar>}</>;
}
export function ChoiceGroup({title,children}:{title:string;children:ReactNode}){
 return <section className="nv-wizard-group" aria-label={title}><h2>{title}</h2><div className="nv-wizard-choices">{children}</div></section>;
}
export function BusinessChoice({title,description,icon,selected,disabled,unavailable,onSelect}:{title:string;description:string;icon:IconName;selected:boolean;disabled:boolean;unavailable?:boolean;onSelect:()=>void}){
 return <ChoiceButton className="nv-business-choice" aria-pressed={selected} disabled={disabled} onClick={onSelect}><span className="nv-business-radio" aria-hidden="true"/><span className="nv-business-icon"><Icon name={icon} size={24}/></span><span className="nv-business-copy"><strong>{title}</strong><small>{description}</small></span>{unavailable&&<Badge tone="warning">Chưa ban hành</Badge>}</ChoiceButton>;
}
export function SummaryHeading({children}:{children:ReactNode}){return <h2 className="nv-summary-heading"><Icon name="file" size={19}/>{children}</h2>}
export function SummaryItem({children,icon='file'}:{children:ReactNode;icon?:IconName}){return <div className="nv-summary-item"><Icon name={icon} size={17}/><span>{children}</span></div>}

/** Keep the progress region and document height stable while a step settles. */
export function WizardColumns({children,progress,transitionKey,ready=true}:{children:ReactNode;progress:ReactNode;transitionKey?:string;ready?:boolean}){
 const columns=useRef<HTMLDivElement>(null),lastNaturalHeight=useRef(0),previousKey=useRef(transitionKey),holding=useRef(false),held=useRef(0),notBefore=useRef(0),readyRef=useRef(ready),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [heldHeight,setHeldHeight]=useState(0);
 // Store only a layout preference, never dossier fields or identity.
 const defaultRail=34,clampRail=(value:number)=>Math.max(27,Math.min(46,value));
 const [railWidth,setRailWidth]=useState(()=>{try{const value=localStorage.getItem('nv.dossier.workbench.rail');return value!==null&&Number.isFinite(Number(value))?clampRail(Number(value)):defaultRail}catch{return defaultRail}});
 const [dragging,setDragging]=useState(false),dragPointer=useRef<number|null>(null),railId=useId();
 useEffect(()=>{if(!dragging){try{localStorage.setItem('nv.dossier.workbench.rail',String(railWidth))}catch{}}},[railWidth,dragging]);
 const resizeRail=(e:ReactPointerEvent<HTMLDivElement>)=>{
  const rect=columns.current?.getBoundingClientRect();if(!rect?.width)return;
  setRailWidth(clampRail(Math.round((rect.right-e.clientX)/rect.width*1000)/10));
 };
 const stopDrag=(e:ReactPointerEvent<HTMLDivElement>)=>{if(dragPointer.current!==e.pointerId)return;dragPointer.current=null;setDragging(false);if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId)};
 // Desktop workbench height follows the actual top of the workspace, not a guessed header size.
 const [workbenchHeight,setWorkbenchHeight]=useState<number>();
 useLayoutEffect(()=>{
  const el=columns.current;if(!el)return;
  const media=window.matchMedia('(min-width:881px)');let frame=0;
  const measure=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{
   if(!media.matches){setWorkbenchHeight(undefined);return}
   const top=el.getBoundingClientRect().top+window.scrollY;
   const height=Math.max(240,Math.floor(window.innerHeight-top-8));
   setWorkbenchHeight(old=>old===height?old:height);
  })};
  const observer=new ResizeObserver(measure);const main=el.closest('.nv-main');
  const header=main?.querySelector('.nv-top');if(header)observer.observe(header);
  window.addEventListener('resize',measure);media.addEventListener('change',measure);measure();
  return()=>{cancelAnimationFrame(frame);observer.disconnect();window.removeEventListener('resize',measure);media.removeEventListener('change',measure)};
 },[]);
 const changed=previousKey.current!==transitionKey;
 // Apply before descendant layout effects can measure an intermediate short panel.
 const reservedHeight=changed?Math.max(lastNaturalHeight.current,heldHeight):heldHeight;
 useLayoutEffect(()=>{
  const element=columns.current;if(!element)return;
  const remember=()=>{
   const height=Math.ceil(element.getBoundingClientRect().height);
   if(!holding.current)lastNaturalHeight.current=height;
   else if(height>held.current){held.current=height;setHeldHeight(height)}
  };
  remember();const observer=new ResizeObserver(remember);observer.observe(element);
  return()=>{observer.disconnect();if(timer.current)clearTimeout(timer.current)};
 },[]);
 useLayoutEffect(()=>{
  readyRef.current=ready;
  const release=()=>{
   if(!holding.current||!readyRef.current)return;
   const remaining=notBefore.current-performance.now();
   if(remaining>0){if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(release,Math.ceil(remaining));return}
   holding.current=false;held.current=0;setHeldHeight(0);
  };
  if(previousKey.current!==transitionKey){
   previousKey.current=transitionKey;
   const height=Math.max(lastNaturalHeight.current,held.current,reservedHeight);
   holding.current=height>0;held.current=height;setHeldHeight(height);
   notBefore.current=performance.now()+WIZARD_SETTLE_MS;
   if(timer.current)clearTimeout(timer.current);
   timer.current=setTimeout(release,WIZARD_SETTLE_MS);
  }else release();
 },[transitionKey,ready,reservedHeight]);
 return <div ref={columns} className={cx('nv-dossier-columns','nv-dossier-workbench',dragging&&'nv-workbench-resizing')} style={{...(!workbenchHeight&&reservedHeight>0?{minHeight:reservedHeight}:{}),...(workbenchHeight?{'--nv-workbench-height':workbenchHeight+'px'}:{}),'--nv-workbench-rail':railWidth+'%'} as CSSProperties}>
  <div className="nv-dossier-primary">{children}</div>
  <div className="nv-workbench-divider" role="separator" tabIndex={0} aria-label="Điều chỉnh độ rộng cột tiến độ" aria-orientation="vertical" aria-controls={railId} aria-valuemin={27} aria-valuemax={46} aria-valuenow={Math.round(railWidth)} aria-valuetext={`Cột tiến độ ${Math.round(railWidth)}%`} title="Kéo để đổi kích thước · Nhấp đúp để đặt lại" onPointerDown={e=>{if(e.button!==0)return;e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);dragPointer.current=e.pointerId;setDragging(true)}} onPointerMove={e=>{if(dragPointer.current===e.pointerId)resizeRail(e)}} onPointerUp={stopDrag} onPointerCancel={stopDrag} onLostPointerCapture={e=>{if(dragPointer.current===e.pointerId){dragPointer.current=null;setDragging(false)}}} onDoubleClick={()=>setRailWidth(defaultRail)} onKeyDown={e=>{let next:number|undefined;if(e.key==='ArrowLeft')next=railWidth+2;else if(e.key==='ArrowRight')next=railWidth-2;else if(e.key==='Home')next=27;else if(e.key==='End')next=46;else if(e.key==='Enter'||e.key==='Escape')next=defaultRail;if(next!==undefined){e.preventDefault();setRailWidth(clampRail(next))}}}><span aria-hidden="true"/></div>
  <aside id={railId} className="nv-dossier-progress" aria-label="Tiến độ hồ sơ"><div className="nv-workbench-progress-tools"><Button variant="ghost" className="nv-workbench-reset" aria-label="Đặt lại độ rộng Workbench" title="Đặt lại tỷ lệ 66/34" onClick={()=>setRailWidth(defaultRail)}><Icon name="sidebar" size={16}/><span>Đặt lại</span></Button></div>{progress}</aside>
 </div>;
}
/** Controlled, reusable stepper rail. Completion is supplied by the caller, not inferred from position. */
export type ProgressStep={label:string;detail:string;complete:boolean;available:boolean};
export function ProgressStepper({steps,current,onSelect}:{steps:readonly ProgressStep[];current:number;onSelect?:(index:number)=>void}){
 const rail=useRef<HTMLOListElement>(null);
 const completed=steps.filter(step=>step.complete).length;
 useLayoutEffect(()=>{
  const element=rail.current;if(!element)return;
  const position=()=>{
   const active=element.querySelector<HTMLElement>('[aria-current="step"]');
   if(!active){element.removeAttribute('data-indicator-ready');return}
   const outer=element.getBoundingClientRect(),target=active.getBoundingClientRect();
   element.style.setProperty('--nv-stepper-x',`${target.left-outer.left-element.clientLeft}px`);
   element.style.setProperty('--nv-stepper-y',`${target.top-outer.top-element.clientTop}px`);
   element.style.setProperty('--nv-stepper-w',`${target.width}px`);
   element.style.setProperty('--nv-stepper-h',`${target.height}px`);
   element.dataset.indicatorReady='true';
  };
  position();const observer=new ResizeObserver(position);observer.observe(element);
  for(const node of element.querySelectorAll('li, .nv-dossier-progress-link'))observer.observe(node);
  return()=>observer.disconnect();
 },[current,steps]);
 return <>
  <div className="nv-progress-meter" role="progressbar" aria-label="Số bước hồ sơ đã hoàn tất" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={completed} aria-valuetext={`${completed} / ${steps.length} bước hoàn tất`}>
   <div className="nv-progress-meter-label"><span>Hoàn tất</span><strong>{completed}/{steps.length} bước</strong></div>
   <div className="nv-progress-meter-track" aria-hidden="true" style={{'--nv-stepper-progress':steps.length?completed/steps.length:0} as CSSProperties}><span/></div>
  </div>
  <nav aria-label="Tiến độ các bước"><ol ref={rail} className="nv-dossier-progress-steps">
   {steps.map((step,index)=><li key={step.label} data-progress-step={index+1} data-complete={step.complete} data-available={step.available}>
    <Button variant="ghost" type="button" className="nv-dossier-progress-link" aria-label={'Mở bước '+(index+1)+': '+step.label} aria-current={current===index?'step':undefined} disabled={!step.available||current===index||!onSelect} onClick={()=>onSelect?.(index)}>
     <span className="nv-dossier-progress-number" aria-hidden="true"><span key={step.complete?'complete':'number'} className="nv-stepper-mark">{step.complete?<Icon name="check" size={16}/>:index+1}</span></span>
     <span><strong>{step.label}</strong><small>{step.detail}</small></span>
    </Button>
   </li>)}
  </ol></nav>
 </>;
}
export function BusinessCategory({title,icon,expanded,disabled,onToggle,children}:{title:string;icon:IconName;expanded:boolean;disabled:boolean;onToggle:()=>void;children:ReactNode}){
 const id=useId(),heading='business-category-'+id,body=heading+'-body';
 return <section className={cx('nv-business-category',expanded&&'nv-business-category-open')}>
 <h3><button id={heading} type="button" className="nv-business-category-toggle" aria-label={title} aria-expanded={expanded} aria-controls={body} disabled={disabled} onClick={onToggle}><Icon name={icon}/><strong>{title}</strong><Icon name="arrowRight" className={expanded?'rotate-90':undefined}/></button></h3>
 <div id={body} role="region" aria-labelledby={heading} hidden={!expanded} className="nv-business-category-body">{children}</div>
 </section>;
}
