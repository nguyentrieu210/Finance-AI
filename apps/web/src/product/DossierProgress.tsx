import {ProgressStepper,type ProgressStep} from '../ui-kit';
export function DossierProgress({business,company,code,status,current,steps,onSelect,documentNote,intakeNote}:{business:string;company?:string;code?:string;status:string;current:number;steps:ProgressStep[];onSelect?:(step:number)=>void;documentNote?:string;intakeNote?:string}){
 return <>
 <h2>Tiến độ hồ sơ</h2>
 <dl className="nv-dossier-progress-facts">
 <div><dt>Nghiệp vụ</dt><dd>{business}</dd></div>
 {company&&<div><dt>Đơn vị</dt><dd>{company}</dd></div>}
 {code&&<div><dt>Mã hồ sơ</dt><dd>{code}</dd></div>}
 <div><dt>Trạng thái</dt><dd>{status}</dd></div>
 </dl>
 {intakeNote&&<p className="nv-intake-progress-note">Trợ lý tài liệu · {intakeNote}</p>}
 <ProgressStepper steps={steps} current={current} onSelect={onSelect}/>
 {documentNote&&<p className="nv-dossier-progress-note">{documentNote}</p>}
 </>;
}
