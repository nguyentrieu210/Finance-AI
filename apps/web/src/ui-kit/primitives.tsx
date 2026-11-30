import {useEffect,useId,useRef,type ReactNode,type HTMLAttributes,type ButtonHTMLAttributes,type Ref,type InputHTMLAttributes,type SelectHTMLAttributes,type TextareaHTMLAttributes} from 'react';
export const cx=(...values:(string|false|null|undefined)[])=>values.filter(Boolean).join(' ');
export type ButtonVariant='primary'|'secondary'|'tab'|'icon'|'danger'|'ghost';
const variants:Record<ButtonVariant,string>={primary:'nv-btn',secondary:'nv-btn-secondary',tab:'nv-btn-tab',icon:'nv-btn-icon',danger:'nv-kit-danger',ghost:'nv-kit-ghost'};
export function Button({variant='secondary',className,type='button',busy,disabled,children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{variant?:ButtonVariant;busy?:boolean;ref?:Ref<HTMLButtonElement>}){
 return <button {...props} type={type} disabled={disabled||busy} aria-busy={busy||undefined} className={cx('nv-control',variants[variant],className)}>{busy&&<span className="nv-kit-spinner" aria-hidden="true"/>}{children}</button>;
}
export function ChoiceButton({className,type='button',...props}:ButtonHTMLAttributes<HTMLButtonElement>){return <button {...props} type={type} className={cx('nv-choice',props['aria-pressed']===true&&'chosen',className)}/>;}
export function Input(props:InputHTMLAttributes<HTMLInputElement>){return <input {...props} className={cx('nv-kit-input',props.className)}/>;}
export function Select(props:SelectHTMLAttributes<HTMLSelectElement>){return <select {...props} className={cx('nv-kit-input',props.className)}/>;}
export function Textarea(props:TextareaHTMLAttributes<HTMLTextAreaElement>){return <textarea {...props} className={cx('nv-kit-input',props.className)}/>;}
export function Checkbox({label,...props}:Omit<InputHTMLAttributes<HTMLInputElement>,'type'>&{label:ReactNode}){return <label className="nv-kit-check"><input {...props} type="checkbox"/><span>{label}</span></label>;}
export function Field({label,hint,error,required,children}: {label:string;hint?:string;error?:string;required?:boolean;children:ReactNode}){
 return <div className="nv-kit-field"><label>{label}{required&&<span className="text-danger" aria-hidden="true"> *</span>}{children}</label>{error?<small className="text-danger" role="alert">{error}</small>:hint&&<small className="text-muted">{hint}</small>}</div>;
}
export function Panel({className,...props}:HTMLAttributes<HTMLElement>){return <section {...props} className={cx('nv-card nv-panel nv-kit-panel',className)}/>;}
export function Toolbar({className,...props}:HTMLAttributes<HTMLDivElement>){return <div {...props} className={cx('nv-kit-toolbar',className)}/>;}
/** Shared compact action row; retains the existing ERP alignment contract. */
export function Row({className,...props}:HTMLAttributes<HTMLDivElement>){return <div {...props} className={cx('nv-row',className)}/>;}
/** Scroll container for specialized tables, without changing their cell semantics. */
export function TableFrame({className,...props}:HTMLAttributes<HTMLDivElement>){return <div {...props} className={cx('nv-table nv-kit-table-frame',className)}/>;}
export function Stack({className,...props}:HTMLAttributes<HTMLDivElement>){return <div {...props} className={cx('grid gap-2 min-w-0',className)}/>;}
export type Tone='neutral'|'success'|'warning'|'danger'|'info';
export function Badge({tone='neutral',children}: {tone?:Tone;children:ReactNode}){return <span className={cx('nv-kit-badge','nv-kit-tone-'+tone)}>{children}</span>;}
export function Alert({tone='info',children}: {tone?:Tone;children:ReactNode}){return <div className={cx('nv-kit-alert','nv-kit-tone-'+tone)} role={tone==='danger'?'alert':'status'}>{children}</div>;}
export function EmptyState({title,description,action}: {title:string;description?:string;action?:ReactNode}){return <div className="nv-empty nv-kit-empty"><strong>{title}</strong>{description&&<p>{description}</p>}{action}</div>;}
export function Loading({label='Đang tải…'}:{label?:string}){return <span className="nv-kit-loading" role="status"><span className="nv-kit-spinner" aria-hidden="true"/>{label}</span>;}
export type Column<T>={key:string;label:ReactNode;cell:(row:T)=>ReactNode;align?:'left'|'right'|'center'};
export function DataTable<T>({columns,rows,rowKey,empty='Chưa có dữ liệu',busy=false}: {columns:Column<T>[];rows:T[];rowKey:(row:T)=>string;empty?:string;busy?:boolean}){
 return <div className="nv-table nv-kit-table" aria-busy={busy}><table><thead><tr>{columns.map(c=><th key={c.key} scope="col" className={cx(c.align==='right'&&'text-right',c.align==='center'&&'text-center')}>{c.label}</th>)}</tr></thead><tbody>{busy?<tr><td colSpan={columns.length}><Loading/></td></tr>:rows.length?rows.map(row=><tr key={rowKey(row)}>{columns.map(c=><td key={c.key} className={cx(c.align==='right'&&'text-right',c.align==='center'&&'text-center')}>{c.cell(row)}</td>)}</tr>):<tr><td colSpan={columns.length}><EmptyState title={empty}/></td></tr>}</tbody></table></div>;
}
export function Pagination({previous,next,onPrevious,onNext,busy}: {previous:boolean;next:boolean;onPrevious:()=>void;onNext:()=>void;busy?:boolean}){return <Toolbar className="nv-kit-pagination"><Button disabled={!previous||busy} onClick={onPrevious}>Trang đầu</Button><Button disabled={!next||busy} onClick={onNext}>Trang tiếp</Button></Toolbar>;}
export function Dialog({open,onClose,title,children,footer,size="default"}: {open:boolean;onClose:()=>void;title:string;children:ReactNode;footer?:ReactNode;size?:"default"|"wide"}){
 const ref=useRef<HTMLDialogElement>(null),id=useId();
 useEffect(()=>{const el=ref.current;if(!el)return;if(open&&!el.open)el.showModal();if(!open&&el.open)el.close();return()=>{if(el.open)el.close()}},[open]);
 return <dialog ref={ref} className={cx("nv-kit-dialog",size==="wide"&&"nv-kit-dialog-wide")} aria-labelledby={id} onCancel={e=>{e.preventDefault();onClose()}}><div className="nv-kit-dialog-head"><strong id={id}>{title}</strong><Button variant="icon" aria-label="Đóng" onClick={onClose}>×</Button></div><div className="nv-kit-dialog-body">{children}</div>{footer&&<div className="nv-kit-dialog-foot">{footer}</div>}</dialog>;
}

/** Compact presentation only: full identifiers remain available for copying and lookup. */
export function CompactCode({value}:{value:string}){
 const match=value.match(/^SYN-([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-([0-9a-f]{12})$/i);
 const short=match?'SYN-'+match[1]+'…'+match[2].slice(-4):value;
 return <span className="nv-compact-code" title={value} aria-label={value}>{short}</span>;
}
