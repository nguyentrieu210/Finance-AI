import {Button,Icon} from '../ui-kit';

type ProgressStep={label:string;detail:string;complete:boolean;available:boolean};
export function DossierProgress({business,company,code,status,current,steps,onSelect,documentNote}:{business:string;company?:string;code?:string;status:string;current:number;steps:ProgressStep[];onSelect?:(step:number)=>void;documentNote?:string}){
 return <>
 <h2>Tiến độ hồ sơ</h2>
 <dl className="nv-dossier-progress-facts">
 <div><dt>Nghiệp vụ</dt><dd>{business}</dd></div>
 {company&&<div><dt>Đơn vị</dt><dd>{company}</dd></div>}
 {code&&<div><dt>Mã hồ sơ</dt><dd>{code}</dd></div>}
 <div><dt>Trạng thái</dt><dd>{status}</dd></div>
 </dl>
 <nav aria-label="Tiến độ các bước"><ol className="nv-dossier-progress-steps">
 {steps.map((step,index)=><li key={step.label} data-progress-step={index+1} data-complete={step.complete}>
 <Button variant="ghost" type="button" className="nv-dossier-progress-link" aria-label={'Mở bước '+(index+1)+': '+step.label} aria-current={current===index?'step':undefined} disabled={!step.available||current===index||!onSelect} onClick={()=>onSelect?.(index)}>
 <span className="nv-dossier-progress-number" aria-hidden="true">{step.complete?<Icon name="check" size={16}/>:index+1}</span>
 <span><strong>{step.label}</strong><small>{step.detail}</small></span>
 </Button>
 </li>)}
 </ol></nav>
 {documentNote&&<p className="nv-dossier-progress-note">{documentNote}</p>}
 </>;
}
