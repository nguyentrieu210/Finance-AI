import type {ReactNode} from 'react';
import {ChoiceButton,Panel,Toolbar,Badge,cx} from './primitives';
import {Icon,type IconName} from './icons';
export function Stepper({steps,current}:{steps:readonly string[];current:number}){
 return <ol className="nv-wizard-steps" aria-label="Các bước lập hồ sơ">{steps.map((s,i)=><li key={s} aria-current={i===current?'step':undefined} className={cx(i===current&&'nv-wizard-current',i<current&&'nv-wizard-done')}><span className="nv-wizard-step-number">{i<current?<Icon name="check"/>:i+1}</span><span>{s}</span></li>)}</ol>;
}
export function WizardLayout({children,summary,actions}:{children:ReactNode;summary:ReactNode;actions:ReactNode}){
 return <><div className="nv-wizard-grid"><Panel className="nv-wizard-options">{children}</Panel><Panel className="nv-wizard-summary">{summary}</Panel></div><Toolbar className="nv-wizard-actions">{actions}</Toolbar></>;
}
export function ChoiceGroup({title,children}:{title:string;children:ReactNode}){
 return <section className="nv-wizard-group" aria-label={title}><h2>{title}</h2><div className="nv-wizard-choices">{children}</div></section>;
}
export function BusinessChoice({title,description,icon,selected,disabled,unavailable,onSelect}:{title:string;description:string;icon:IconName;selected:boolean;disabled:boolean;unavailable?:boolean;onSelect:()=>void}){
 return <ChoiceButton className="nv-business-choice" aria-pressed={selected} disabled={disabled} onClick={onSelect}><span className="nv-business-radio" aria-hidden="true"/><span className="nv-business-icon"><Icon name={icon} size={24}/></span><span className="nv-business-copy"><strong>{title}</strong><small>{description}</small></span>{unavailable&&<Badge tone="warning">Chưa ban hành</Badge>}</ChoiceButton>;
}
export function SummaryHeading({children}:{children:ReactNode}){return <h2 className="nv-summary-heading"><Icon name="file" size={19}/>{children}</h2>}
export function SummaryItem({children,icon='file'}:{children:ReactNode;icon?:IconName}){return <div className="nv-summary-item"><Icon name={icon} size={17}/><span>{children}</span></div>}
