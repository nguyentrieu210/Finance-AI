import {useEffect,useId,useRef,type ReactNode} from 'react';
import {ChoiceButton,Panel,Toolbar,Badge,cx} from './primitives';
import {Icon,type IconName} from './icons';
export function Stepper({steps,current}:{steps:readonly string[];current:number}){
 return <ol className="nv-wizard-steps" aria-label="Các bước lập hồ sơ">{steps.map((s,i)=><li key={s} aria-current={i===current?'step':undefined} className={cx(i===current&&'nv-wizard-current',i<current&&'nv-wizard-done')}><span className="nv-wizard-step-number">{i<current?<Icon name="check"/>:i+1}</span><span>{s}</span></li>)}</ol>;
}
export function WizardStep({index,title,active,visible=true,complete=false,summary,disabled=false,onOpen,actionLabel='Xem lại',children,actions}:{index:number;title:string;active:boolean;visible?:boolean;complete?:boolean;summary?:ReactNode;disabled?:boolean;onOpen?:()=>void;actionLabel?:string;children:ReactNode;actions?:ReactNode}){
 const instance=useId(),heading=useRef<HTMLButtonElement>(null),headingId='dossier-step-'+instance,bodyId=headingId+'-body';
 useEffect(()=>{
  if(!active||!visible)return;
  heading.current?.focus({preventScroll:true});
  heading.current?.scrollIntoView({block:'nearest'});
 },[active,visible]);
 return <section className={cx('nv-accordion-step',active&&'nv-accordion-active',complete&&'nv-accordion-complete')} hidden={!visible} data-wizard-step={index+1}>
  <h2 className="nv-accordion-heading"><button ref={heading} id={headingId} type="button" className="nv-accordion-toggle" aria-label={'Bước '+(index+1)+': '+title} aria-expanded={active} aria-controls={bodyId} aria-disabled={active||disabled||!onOpen} disabled={disabled&&!active} onClick={()=>{if(!active)onOpen?.()}}>
   <span className="nv-accordion-number" aria-hidden="true">{complete&&!active?<Icon name="check"/>:index+1}</span>
   <span className="nv-accordion-copy"><strong>{title}</strong>{!active&&summary&&<span className="nv-accordion-summary">{summary}</span>}</span>
   <span className="nv-accordion-action">{active?'Đang thực hiện':actionLabel}<Icon name="arrowRight" className={active?'rotate-90':undefined}/></span>
  </button></h2>
  <div id={bodyId} role="region" aria-labelledby={headingId} hidden={!active} className="nv-accordion-content">
   <div className="nv-accordion-body">{children}</div>
   {actions&&<div className="nv-accordion-actions">{actions}</div>}
  </div>
 </section>;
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

/** Keep the same progress region beside every wizard step. */
export function WizardColumns({children,progress}:{children:ReactNode;progress:ReactNode}){
 return <div className="nv-dossier-columns"><div className="nv-dossier-primary">{children}</div><aside className="nv-dossier-progress" aria-label="Tiến độ hồ sơ">{progress}</aside></div>;
}
export function BusinessCategory({title,icon,expanded,disabled,onToggle,children}:{title:string;icon:IconName;expanded:boolean;disabled:boolean;onToggle:()=>void;children:ReactNode}){
 const id=useId(),heading='business-category-'+id,body=heading+'-body';
 return <section className={cx('nv-business-category',expanded&&'nv-business-category-open')}>
 <h3><button id={heading} type="button" className="nv-business-category-toggle" aria-label={title} aria-expanded={expanded} aria-controls={body} disabled={disabled} onClick={onToggle}><Icon name={icon}/><strong>{title}</strong><Icon name="arrowRight" className={expanded?'rotate-90':undefined}/></button></h3>
 <div id={body} role="region" aria-labelledby={heading} hidden={!expanded} className="nv-business-category-body">{children}</div>
 </section>;
}
