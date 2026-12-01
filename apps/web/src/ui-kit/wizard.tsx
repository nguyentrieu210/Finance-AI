import {useEffect,useLayoutEffect,useId,useRef,useState,type ReactNode,type TransitionEvent} from 'react';
import {ChoiceButton,Panel,Toolbar,Badge,cx} from './primitives';
import {Icon,type IconName} from './icons';
export function Stepper({steps,current}:{steps:readonly string[];current:number}){
 return <ol className="nv-wizard-steps" aria-label="Các bước lập hồ sơ">{steps.map((s,i)=><li key={s} aria-current={i===current?'step':undefined} className={cx(i===current&&'nv-wizard-current',i<current&&'nv-wizard-done')}><span className="nv-wizard-step-number">{i<current?<Icon name="check"/>:i+1}</span><span>{s}</span></li>)}</ol>;
}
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
  const settleLater=()=>{timer.current=setTimeout(()=>setPhase(open?'open':'closed'),240)};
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
   notBefore.current=performance.now()+260;
   if(timer.current)clearTimeout(timer.current);
   timer.current=setTimeout(release,260);
  }else release();
 },[transitionKey,ready,reservedHeight]);
 return <div ref={columns} className="nv-dossier-columns" style={reservedHeight>0?{minHeight:reservedHeight}:undefined}><div className="nv-dossier-primary">{children}</div><aside className="nv-dossier-progress" aria-label="Tiến độ hồ sơ">{progress}</aside></div>;
}
export function BusinessCategory({title,icon,expanded,disabled,onToggle,children}:{title:string;icon:IconName;expanded:boolean;disabled:boolean;onToggle:()=>void;children:ReactNode}){
 const id=useId(),heading='business-category-'+id,body=heading+'-body';
 return <section className={cx('nv-business-category',expanded&&'nv-business-category-open')}>
 <h3><button id={heading} type="button" className="nv-business-category-toggle" aria-label={title} aria-expanded={expanded} aria-controls={body} disabled={disabled} onClick={onToggle}><Icon name={icon}/><strong>{title}</strong><Icon name="arrowRight" className={expanded?'rotate-90':undefined}/></button></h3>
 <div id={body} role="region" aria-labelledby={heading} hidden={!expanded} className="nv-business-category-body">{children}</div>
 </section>;
}
